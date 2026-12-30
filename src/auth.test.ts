import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthSessionResponse } from '../shared/types';
import type { Bindings } from './env';
import { app } from './index';
import {
  constantTimeEqual,
  DEV_BYPASS_USER,
  isDevAuthBypassEnabled,
  isSecureCookieRequest,
  parseCookieHeader,
  resolveAppOrigin,
  sha256Base64Url,
  signSessionJwt,
  verifySessionJwt
} from './lib/auth';

const TEST_SESSION_SECRET = 'super-secret-jwt-signing-key-at-least-32-chars';

async function seedAuthSession(email: string, secret = TEST_SESSION_SECRET): Promise<string> {
  const jwt = await signSessionJwt({ email: email.toLowerCase(), name: 'Owner', picture: '' }, secret);
  return `pv_session=${jwt}`;
}

function loadMigration(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../migrations/${name}`, import.meta.url)), 'utf8');
}

const ALL_MIGRATIONS = [
  '0001_initial_schema.sql',
  '0002_clients_and_services.sql',
  '0003_payments_mvp.sql',
  '0004_ledger_integrity_triggers.sql',
  '0005_catalog_and_estimates.sql',
  '0006_client_blocking.sql',
  '0007_simplify_clients_and_prospect_estimates.sql',
  '0008_auth_and_catalog_cleanup.sql',
  '0009_drop_catalog_description.sql',
  '0010_payment_obligation_items.sql'
];

interface MockD1 extends D1Database {
  raw: DatabaseSync;
}

function createMemoryD1(migrations = ALL_MIGRATIONS): MockD1 {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec(`
    CREATE TABLE IF NOT EXISTS d1_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE,
      applied_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  for (const file of migrations) {
    raw.exec(loadMigration(file));
    raw.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(file);
  }

  const makeStatement = (sql: string, bound: unknown[] = []): D1PreparedStatement => {
    return {
      bind(...values: unknown[]) {
        return makeStatement(sql, values);
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        const row = raw.prepare(sql).get(...(bound as never[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const rows = raw.prepare(sql).all(...(bound as never[]));
        return { results: rows as T[], success: true, meta: { duration: 0 } } as D1Result<T>;
      },
      async run(): Promise<D1Result> {
        const info = raw.prepare(sql).run(...(bound as never[]));
        return {
          results: [],
          success: true,
          meta: { duration: 0, changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) }
        } as D1Result;
      }
    } as unknown as D1PreparedStatement;
  };

  return {
    raw,
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(statements: D1PreparedStatement[]) {
      const out: D1Result[] = [];
      for (const s of statements) {
        out.push(await s.run());
      }
      return out;
    },
    async exec(sql: string) {
      raw.exec(sql);
      return { count: 1, duration: 0 };
    },
    async dump() {
      return new ArrayBuffer(0);
    }
  } as unknown as MockD1;
}

function makeEnv(db: D1Database, overrides: Partial<Bindings> = {}): Bindings {
  return {
    DB: db,
    APP_ENV: 'production',
    APP_VERSION: '0.6.0',
    DATABASE_LABEL: 'cloudflare-d1:payvault-db',
    GOOGLE_CLIENT_ID: 'client-123.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'secret-456',
    SESSION_SECRET: TEST_SESSION_SECRET,
    ALLOWED_EMAILS: 'owner@example.com, Second@Example.com',
    ...overrides
  };
}

function base64Url(input: string | Uint8Array): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : Buffer.from(input);
  return buf.toString('base64url');
}

async function generateTestKeypair() {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256'
    },
    true,
    ['sign', 'verify']
  );
  const publicJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey & {
    kid: string;
    alg: string;
    use: string;
  };
  publicJwk.kid = 'test-key-1';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  return { privateKey: pair.privateKey, publicJwk };
}

async function signJwt(
  privateKey: CryptoKey,
  payload: Record<string, unknown>,
  headerOverrides: Record<string, unknown> = {}
): Promise<string> {
  const header = { alg: 'RS256', typ: 'JWT', kid: 'test-key-1', ...headerOverrides };
  const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${base64Url(new Uint8Array(sig))}`;
}

function extractSetCookies(res: Response): string[] {
  const hdrs = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof hdrs.getSetCookie === 'function') {
    return hdrs.getSetCookie();
  }
  const single = res.headers.get('Set-Cookie');
  return single ? [single] : [];
}

function extractCookiePair(setCookies: string[], name: string): { raw: string; pair: string; value: string } | null {
  for (const cookie of setCookies) {
    const pair = cookie.split(';')[0] ?? '';
    if (pair.startsWith(`${name}=`)) {
      return { raw: cookie, pair, value: pair.slice(name.length + 1) };
    }
  }
  return null;
}

function stubGoogleFetch(
  idToken: string,
  publicJwk: JsonWebKey,
  onTokenBody?: (body: string) => void
) {
  const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://oauth2.googleapis.com/token') {
      if (onTokenBody && typeof init?.body === 'string') {
        onTokenBody(init.body);
      }
      return new Response(JSON.stringify({ id_token: idToken }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response('unexpected url', { status: 500 });
  });
  vi.stubGlobal('fetch', mockFetch);
  return mockFetch;
}

async function startOAuthFlow(env: Bindings, baseUrl = 'https://payvault.example.com') {
  const startRes = await app.request(`${baseUrl}/api/auth/google`, {}, env);
  expect(startRes.status).toBe(302);
  const authLocation = new URL(startRes.headers.get('Location') ?? '');
  const oauthCookie = extractCookiePair(extractSetCookies(startRes), 'pv_oauth');
  expect(oauthCookie).not.toBeNull();
  const [state, verifier, nonce] = oauthCookie!.value.split('.');
  return { startRes, authLocation, oauthCookie: oauthCookie!, state, verifier, nonce };
}

describe('Auth utilities', () => {
  it('parses cookies, checks constant-time equality, and resolves origins safely', () => {
    const parsed = parseCookieHeader('pv_session=abc=def; malformed; empty=;  pv_oauth=x.y.z ');
    expect(parsed.get('pv_session')).toBe('abc=def');
    expect(parsed.get('pv_oauth')).toBe('x.y.z');
    expect(parsed.has('malformed')).toBe(false);
    expect(constantTimeEqual('same-value', 'same-value')).toBe(true);
    expect(constantTimeEqual('same-value', 'diff-value')).toBe(false);
    expect(constantTimeEqual('short', 'much-longer')).toBe(false);
    expect(resolveAppOrigin('http://localhost:8787/api/auth/google')).toBe('http://localhost:8787');
    expect(resolveAppOrigin('http://localhost:8787/api/auth/google', 'https://payvault.workers.dev/path')).toBe(
      'https://payvault.workers.dev'
    );
    expect(() => resolveAppOrigin('http://localhost:8787/', 'javascript:alert(1)')).toThrow();
    expect(isSecureCookieRequest('https://payvault.workers.dev/', 'development')).toBe(true);
    expect(isSecureCookieRequest('http://localhost:8787/', 'development')).toBe(false);
    expect(isSecureCookieRequest('http://localhost:8787/', 'production')).toBe(true);
  });
});

describe('PayVault v0.5.0 Auth & Catalog Cleanup', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('protects /api/* with 401 while keeping health, app-info, and auth/me public', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);

    expect((await app.request('/api/health', {}, env)).status).toBe(200);
    expect((await app.request('/api/app-info', {}, env)).status).toBe(200);

    const meRes = await app.request('/api/auth/me', {}, env);
    expect(meRes.status).toBe(200);
    expect((await meRes.json()) as AuthSessionResponse).toEqual({
      authenticated: false,
      configured: true,
      user: null
    });

    for (const path of ['/api/clients', '/api/catalog', '/api/estimates', '/api/overview', '/api/settings/theme']) {
      const res = await app.request(path, {}, env);
      expect(res.status).toBe(401);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe('UNAUTHORIZED');
    }
  });

  it('fails closed when GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET, or ALLOWED_EMAILS is missing or weak', async () => {
    const db = createMemoryD1();
    const missingCases: Partial<Bindings>[] = [
      { GOOGLE_CLIENT_ID: '' },
      { GOOGLE_CLIENT_SECRET: '   ' },
      { SESSION_SECRET: '' },
      { SESSION_SECRET: 'too-short-secret' },
      { ALLOWED_EMAILS: ' , , ' }
    ];
    for (const overrides of missingCases) {
      const env = makeEnv(db, overrides);
      const start = await app.request('/api/auth/google', {}, env);
      expect(start.status).toBe(302);
      expect(start.headers.get('Location')).toBe('/?auth_error=not_configured');
      expect((await app.request('/api/clients', {}, env)).status).toBe(401);
      const me = (await (await app.request('/api/auth/me', {}, env)).json()) as AuthSessionResponse;
      expect(me).toEqual({ authenticated: false, configured: false, user: null });
      const cb = await app.request('/api/auth/callback?code=abc&state=xyz', {}, env);
      expect(cb.status).toBe(302);
      expect(cb.headers.get('Location')).toBe('/?auth_error=not_configured');
    }

    const badUrlEnv = makeEnv(db, { APP_URL: 'ftp://bad.example' });
    const badStart = await app.request('/api/auth/google', {}, badUrlEnv);
    expect(badStart.status).toBe(302);
    expect(badStart.headers.get('Location')).toBe('/?auth_error=not_configured');
  });

  it('bypasses auth ONLY when DEV_AUTH_BYPASS=true, APP_ENV=development, and host is localhost', async () => {
    const db = createMemoryD1();
    const bypassEnv = makeEnv(db, {
      APP_ENV: 'development',
      DEV_AUTH_BYPASS: 'true',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      SESSION_SECRET: '',
      ALLOWED_EMAILS: ''
    });

    expect(isDevAuthBypassEnabled(bypassEnv, 'http://localhost:8787/api/clients')).toBe(true);
    expect(isDevAuthBypassEnabled(bypassEnv, 'http://127.0.0.1:8787/api/clients')).toBe(true);

    const meRes = await app.request('http://localhost:8787/api/auth/me', {}, bypassEnv);
    expect(meRes.status).toBe(200);
    expect((await meRes.json()) as AuthSessionResponse).toEqual({
      authenticated: true,
      configured: true,
      user: DEV_BYPASS_USER
    });
    expect((await app.request('http://localhost:8787/api/clients', {}, bypassEnv)).status).toBe(200);

    const blockedUrls = [
      'https://payvault.vrajeshshah.workers.dev/api/clients',
      'http://localhost.evil.com/api/clients',
      'http://evil.com/api/clients?host=localhost',
      'invalid-url'
    ];
    for (const url of blockedUrls) {
      expect(isDevAuthBypassEnabled(bypassEnv, url), url).toBe(false);
    }
    expect((await app.request('https://payvault.vrajeshshah.workers.dev/api/clients', {}, bypassEnv)).status).toBe(401);
    expect((await app.request('http://localhost.evil.com/api/clients', {}, bypassEnv)).status).toBe(401);

    const blockedEnvs: Partial<Bindings>[] = [
      { APP_ENV: 'production', DEV_AUTH_BYPASS: 'true' },
      { APP_ENV: 'staging', DEV_AUTH_BYPASS: 'true' },
      { APP_ENV: '', DEV_AUTH_BYPASS: 'true' },
      { APP_ENV: 'development', DEV_AUTH_BYPASS: 'TRUE' },
      { APP_ENV: 'development', DEV_AUTH_BYPASS: '1' },
      { APP_ENV: 'development', DEV_AUTH_BYPASS: 'false' },
      { APP_ENV: 'development', DEV_AUTH_BYPASS: undefined }
    ];
    for (const overrides of blockedEnvs) {
      const env = makeEnv(db, { ...overrides, GOOGLE_CLIENT_ID: '' });
      expect((await app.request('http://localhost:8787/api/clients', {}, env)).status).toBe(401);
      const me = (await (await app.request('http://localhost:8787/api/auth/me', {}, env)).json()) as AuthSessionResponse;
      expect(me.authenticated).toBe(false);
    }
  });

  it('completes OAuth Authorization Code + PKCE flow and issues a stateless HS256 JWT cookie without touching D1', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db, { APP_URL: 'https://payvault.vrajeshshah.workers.dev' });
    const { privateKey, publicJwk } = await generateTestKeypair();

    const { authLocation, oauthCookie, state, verifier, nonce } = await startOAuthFlow(
      env,
      'https://payvault.vrajeshshah.workers.dev'
    );
    expect(authLocation.origin).toBe('https://accounts.google.com');
    expect(authLocation.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authLocation.searchParams.get('code_challenge')).toBe(await sha256Base64Url(verifier));
    expect(authLocation.searchParams.get('redirect_uri')).toBe('https://payvault.vrajeshshah.workers.dev/api/auth/callback');
    expect(oauthCookie.raw).toContain('HttpOnly');
    expect(oauthCookie.raw).toContain('SameSite=Lax');
    expect(oauthCookie.raw).toContain('Secure');
    expect(oauthCookie.raw).toContain('Path=/api/auth');

    const nowSec = Math.floor(Date.now() / 1000);
    const idToken = await signJwt(privateKey, {
      iss: 'https://accounts.google.com',
      aud: env.GOOGLE_CLIENT_ID,
      exp: nowSec + 300,
      iat: nowSec,
      nonce,
      email: 'Owner@Example.com',
      email_verified: true,
      name: 'Owner Name',
      picture: 'https://lh3.googleusercontent.com/avatar.png'
    });

    let tokenBody = '';
    stubGoogleFetch(idToken, publicJwk, (body) => {
      tokenBody = body;
    });

    const cbRes = await app.request(
      `https://payvault.vrajeshshah.workers.dev/api/auth/callback?code=auth-code-1&state=${encodeURIComponent(state)}`,
      { headers: { Cookie: oauthCookie.pair } },
      env
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('Location')).toBe('/');
    expect(tokenBody).toContain(`code_verifier=${encodeURIComponent(verifier)}`);

    const setCookies = extractSetCookies(cbRes);
    const sessionCookie = extractCookiePair(setCookies, 'pv_session');
    expect(sessionCookie).not.toBeNull();
    expect(sessionCookie!.raw).toContain('HttpOnly');
    expect(sessionCookie!.raw).toContain('SameSite=Lax');
    expect(sessionCookie!.raw).toContain('Secure');
    expect(sessionCookie!.raw).toContain('Path=/');
    expect(sessionCookie!.raw).toContain('Max-Age=604800');
    const clearedOAuth = extractCookiePair(setCookies, 'pv_oauth');
    expect(clearedOAuth?.raw).toContain('Max-Age=0');

    // Verify stateless HS256 JWT claims and that NO sessions table exists in D1.
    const rawToken = sessionCookie!.value;
    expect(rawToken.split('.')).toHaveLength(3);
    const verified = await verifySessionJwt(rawToken, TEST_SESSION_SECRET, new Set(['owner@example.com']));
    expect(verified).toEqual({
      email: 'owner@example.com',
      name: 'Owner Name',
      picture: 'https://lh3.googleusercontent.com/avatar.png'
    });
    expect(await verifySessionJwt(rawToken, 'w'.repeat(40), new Set(['owner@example.com']))).toBeNull();
    const expiredJwt = await signSessionJwt(
      { email: 'owner@example.com', name: 'Owner Name', picture: '' },
      TEST_SESSION_SECRET,
      Math.floor(Date.now() / 1000) - 700_000
    );
    expect(await verifySessionJwt(expiredJwt, TEST_SESSION_SECRET, new Set(['owner@example.com']))).toBeNull();
    const tables = (db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name);
    expect(tables).not.toContain('sessions');

    const meRes = await app.request('/api/auth/me', { headers: { Cookie: sessionCookie!.pair } }, env);
    expect((await meRes.json()) as AuthSessionResponse).toEqual({
      authenticated: true,
      configured: true,
      user: {
        email: 'owner@example.com',
        name: 'Owner Name',
        picture: 'https://lh3.googleusercontent.com/avatar.png'
      }
    });

    const clientsRes = await app.request('/api/clients', { headers: { Cookie: sessionCookie!.pair } }, env);
    expect(clientsRes.status).toBe(200);
  });

  it('rejects cancelled, invalid state, unverified, non-whitelisted, lookalike, and tampered ID tokens', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const { privateKey, publicJwk } = await generateTestKeypair();
    const otherPair = await generateTestKeypair();
    const nowSec = Math.floor(Date.now() / 1000);

    // Cancelled
    const cancelRes = await app.request('https://payvault.example.com/api/auth/callback?error=access_denied', {}, env);
    expect(cancelRes.status).toBe(302);
    expect(cancelRes.headers.get('Location')).toBe('/?auth_error=cancelled');

    // Mismatched state
    const badStateFlow = await startOAuthFlow(env);
    const badStateRes = await app.request(
      'https://payvault.example.com/api/auth/callback?code=c1&state=wrong-state',
      { headers: { Cookie: badStateFlow.oauthCookie.pair } },
      env
    );
    expect(badStateRes.headers.get('Location')).toBe('/?auth_error=invalid_state');

    const invalidTokenCases: Array<{
      label: string;
      key: CryptoKey;
      claims: Record<string, unknown>;
      expectedError: string;
    }> = [
      {
        label: 'non-whitelisted',
        key: privateKey,
        claims: { iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, exp: nowSec + 300, email: 'intruder@example.com', email_verified: true },
        expectedError: 'access_denied'
      },
      {
        label: 'lookalike',
        key: privateKey,
        claims: { iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, exp: nowSec + 300, email: 'owner@example.com.evil.com', email_verified: true },
        expectedError: 'access_denied'
      },
      {
        label: 'unverified-email',
        key: privateKey,
        claims: { iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, exp: nowSec + 300, email: 'owner@example.com', email_verified: false },
        expectedError: 'oauth_failed'
      },
      {
        label: 'bad-signature',
        key: otherPair.privateKey,
        claims: { iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, exp: nowSec + 300, email: 'owner@example.com', email_verified: true },
        expectedError: 'oauth_failed'
      },
      {
        label: 'wrong-aud',
        key: privateKey,
        claims: { iss: 'https://accounts.google.com', aud: 'other-client', exp: nowSec + 300, email: 'owner@example.com', email_verified: true },
        expectedError: 'oauth_failed'
      },
      {
        label: 'wrong-iss',
        key: privateKey,
        claims: { iss: 'https://evil.example.com', aud: env.GOOGLE_CLIENT_ID, exp: nowSec + 300, email: 'owner@example.com', email_verified: true },
        expectedError: 'oauth_failed'
      },
      {
        label: 'expired',
        key: privateKey,
        claims: { iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, exp: nowSec - 10, email: 'owner@example.com', email_verified: true },
        expectedError: 'oauth_failed'
      },
      {
        label: 'wrong-nonce',
        key: privateKey,
        claims: { iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, exp: nowSec + 300, email: 'owner@example.com', email_verified: true, nonce: 'wrong-nonce' },
        expectedError: 'oauth_failed'
      }
    ];

    for (const tc of invalidTokenCases) {
      const flow = await startOAuthFlow(env);
      const token = await signJwt(tc.key, { nonce: flow.nonce, ...tc.claims });
      stubGoogleFetch(token, publicJwk);
      const cbRes = await app.request(
        `https://payvault.example.com/api/auth/callback?code=c1&state=${encodeURIComponent(flow.state)}`,
        { headers: { Cookie: flow.oauthCookie.pair } },
        env
      );
      expect(cbRes.status, tc.label).toBe(302);
      expect(cbRes.headers.get('Location'), tc.label).toBe(`/?auth_error=${tc.expectedError}`);
      expect(extractCookiePair(extractSetCookies(cbRes), 'pv_session'), tc.label).toBeNull();
    }

    const tamperedPayload = `${base64Url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${base64Url(JSON.stringify({ email: 'owner@example.com', exp: nowSec + 300 }))}.sig`;
    expect(await verifySessionJwt(tamperedPayload, TEST_SESSION_SECRET, new Set(['owner@example.com']))).toBeNull();
  });

  it('revokes access immediately when removed from ALLOWED_EMAILS, clears cookie on logout, and isolates two users', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const cookieA = await seedAuthSession('owner@example.com');
    const cookieB = await seedAuthSession('second@example.com');

    expect((await app.request('/api/clients', { headers: { Cookie: cookieA } }, env)).status).toBe(200);
    expect((await app.request('/api/clients', { headers: { Cookie: cookieB } }, env)).status).toBe(200);

    // Logout guards
    expect((await app.request('/api/auth/logout', { method: 'GET' }, env)).status).toBe(405);
    expect((await app.request('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' }, env)).status).toBe(415);
    expect((await app.request('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' }, body: '{}' }, env)).status).toBe(403);

    // Logout clears cookie for user A while leaving user B active
    const logoutRes = await app.request(
      'https://payvault.example.com/api/auth/logout',
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieA }, body: '{}' },
      env
    );
    expect(logoutRes.status).toBe(200);
    expect(extractCookiePair(extractSetCookies(logoutRes), 'pv_session')?.raw).toContain('Max-Age=0');
    expect((await app.request('/api/clients', { headers: { Cookie: cookieB } }, env)).status).toBe(200);

    // Remove user B from ALLOWED_EMAILS -> immediate 401 without any DB state
    const revokedEnv = makeEnv(db, { ALLOWED_EMAILS: 'owner@example.com' });
    expect((await app.request('/api/clients', { headers: { Cookie: cookieB } }, revokedEnv)).status).toBe(401);
    expect((await app.request('/api/clients', { headers: { Cookie: cookieA } }, revokedEnv)).status).toBe(200);

    // Rotating SESSION_SECRET immediately invalidates all previously issued JWTs
    const rotatedEnv = makeEnv(db, { SESSION_SECRET: 'rotated-session-secret-at-least-32-chars-long' });
    expect((await app.request('/api/clients', { headers: { Cookie: cookieA } }, rotatedEnv)).status).toBe(401);
  });

  it('migrates populated 0001-0007 database to 0008 preserving rows and estimate_items FKs inside BEGIN...COMMIT', () => {
    const db = createMemoryD1(ALL_MIGRATIONS.slice(0, 7));
    db.raw
      .prepare(
        "INSERT INTO service_catalog (id, name, description, default_amount_paise, billing_type, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run('cat-1', 'GST Filing', 'Monthly filing', 150000, 'recurring', 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    db.raw
      .prepare(
        "INSERT INTO estimates (id, estimate_number, client_id, prospect_name, prospect_phone, title, billing_term, custom_days, status, total_paise, due_date, notes, approved_at, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run('est-1', 'EST-0001', 'Rohan', '+91 9876543210', 'Annual', '1_year', 'draft', 150000, '', '', '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    db.raw
      .prepare(
        'INSERT INTO estimate_items (id, estimate_id, catalog_service_id, service_name, amount_paise, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('item-1', 'est-1', 'cat-1', 'GST Filing', 150000, 0);

    db.raw.exec('BEGIN;');
    db.raw.exec(loadMigration('0008_auth_and_catalog_cleanup.sql'));
    db.raw.exec('COMMIT;');

    const fkErrors = db.raw.prepare('PRAGMA foreign_key_check').all();
    expect(fkErrors).toEqual([]);

    const catalogCols = (db.raw.prepare('PRAGMA table_info(service_catalog)').all() as Array<{ name: string }>).map(
      (c) => c.name
    );
    expect(catalogCols).not.toContain('billing_type');
    expect(catalogCols).toEqual([
      'id',
      'name',
      'description',
      'default_amount_paise',
      'status',
      'created_at',
      'updated_at'
    ]);

    const catRow = db.raw.prepare('SELECT id, name, description, default_amount_paise, status FROM service_catalog WHERE id = ?').get('cat-1') as Record<string, unknown>;
    expect(catRow).toEqual({
      id: 'cat-1',
      name: 'GST Filing',
      description: 'Monthly filing',
      default_amount_paise: 150000,
      status: 'active'
    });
    const itemRow = db.raw.prepare('SELECT catalog_service_id FROM estimate_items WHERE id = ?').get('item-1') as { catalog_service_id: string };
    expect(itemRow.catalog_service_id).toBe('cat-1');

    const tables = (db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name);
    expect(tables).not.toContain('sessions');
  });

  it('migrates populated 0001-0008 database to 0009 dropping description while preserving rows and estimate_items FKs', () => {
    const db = createMemoryD1(ALL_MIGRATIONS.slice(0, 8));
    db.raw
      .prepare(
        "INSERT INTO service_catalog (id, name, description, default_amount_paise, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run('cat-9', 'ITR Filing', 'Drop this description', 250000, 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    db.raw
      .prepare(
        "INSERT INTO estimates (id, estimate_number, client_id, prospect_name, prospect_phone, title, billing_term, custom_days, status, total_paise, due_date, notes, approved_at, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run('est-9', 'EST-0009', 'Meera', '+91 9876543210', 'Annual', '1_year', 'draft', 250000, '', '', '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    db.raw
      .prepare(
        'INSERT INTO estimate_items (id, estimate_id, catalog_service_id, service_name, amount_paise, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('item-9', 'est-9', 'cat-9', 'ITR Filing', 250000, 0);

    db.raw.exec('BEGIN;');
    db.raw.exec(loadMigration('0009_drop_catalog_description.sql'));
    db.raw.exec('COMMIT;');

    expect(db.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    const catalogCols = (db.raw.prepare('PRAGMA table_info(service_catalog)').all() as Array<{ name: string }>).map(
      (c) => c.name
    );
    expect(catalogCols).not.toContain('description');
    expect(catalogCols).toEqual([
      'id',
      'name',
      'default_amount_paise',
      'status',
      'created_at',
      'updated_at'
    ]);

    const indexes = (db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'service_catalog'").all() as Array<{ name: string }>).map((i) => i.name);
    expect(indexes).toContain('idx_service_catalog_name_nocase');
    expect(indexes).toContain('idx_service_catalog_status');

    const catRow = db.raw.prepare('SELECT id, name, default_amount_paise, status FROM service_catalog WHERE id = ?').get('cat-9');
    expect(catRow).toEqual({
      id: 'cat-9',
      name: 'ITR Filing',
      default_amount_paise: 250000,
      status: 'active'
    });
    const itemRow = db.raw.prepare('SELECT catalog_service_id FROM estimate_items WHERE id = ?').get('item-9') as { catalog_service_id: string };
    expect(itemRow.catalog_service_id).toBe('cat-9');
  });

  it('rejects billingType and description on POST and PUT /api/catalog with 400', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const cookie = await seedAuthSession('owner@example.com');

    const createBad = await app.request(
      '/api/catalog',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'GST', billingType: 'recurring' })
      },
      env
    );
    expect(createBad.status).toBe(400);

    const createBadDesc = await app.request(
      '/api/catalog',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'GST', description: 'Monthly' })
      },
      env
    );
    expect(createBadDesc.status).toBe(400);

    const createOk = await app.request(
      '/api/catalog',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'GST' })
      },
      env
    );
    expect(createOk.status).toBe(201);
    const created = (await createOk.json()) as Record<string, unknown>;
    expect(created).not.toHaveProperty('billingType');
    expect(created).not.toHaveProperty('description');

    const updateBad = await app.request(
      `/api/catalog/${String(created.id)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'GST Updated', billingType: 'one_time' })
      },
      env
    );
    expect(updateBad.status).toBe(400);

    const updateBadDesc = await app.request(
      `/api/catalog/${String(created.id)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'GST Updated', description: 'Should fail' })
      },
      env
    );
    expect(updateBadDesc.status).toBe(400);
  });
});
