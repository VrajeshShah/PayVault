import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { app as rawApp } from './index';
import type { Bindings } from './env';
import type { AppInfo, Client, ClientPage, Service, ServicePage } from '../shared/types';

const TEST_SESSION_SECRET = 'test-session-secret-must-be-at-least-32-bytes-long';
const TEST_AUTH_ENV = {
  GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'test-secret',
  SESSION_SECRET: TEST_SESSION_SECRET,
  ALLOWED_EMAILS: 'owner@example.com'
};
function makeTestSessionCookie(email = 'owner@example.com'): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ sub: email, email, name: 'Owner', picture: '', iat: nowSec, exp: nowSec + 604800 })
  ).toString('base64url');
  const sig = createHmac('sha256', TEST_SESSION_SECRET).update(`${header}.${payload}`).digest('base64url');
  return `pv_session=${header}.${payload}.${sig}`;
}
const authCookies = new WeakMap<D1Database, string>();
const app = {
  request(input: RequestInfo | URL, init?: RequestInit, env?: Bindings) {
    const cookie = env?.DB ? authCookies.get(env.DB) : undefined;
    if (!cookie) return rawApp.request(input, init, env);
    const headers = new Headers(init?.headers);
    if (!headers.has('Cookie')) headers.set('Cookie', cookie);
    return rawApp.request(input, { ...init, headers }, env);
  }
};

function loadMigration(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../migrations/${name}`, import.meta.url)), 'utf8');
}

interface MockD1 extends D1Database {
  raw: DatabaseSync;
  queryCount: number;
  resetQueryCount: () => void;
}

function createMemoryD1(applyMigrations = true): MockD1 {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec(`
    CREATE TABLE IF NOT EXISTS d1_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE,
      applied_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  if (applyMigrations) {
    for (const file of [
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
    ]) {
      raw.exec(loadMigration(file));
      raw.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(file);
    }
  }

  let queryCount = 0;

  const makeStatement = (sql: string, bound: unknown[] = []): D1PreparedStatement => {
    const stmt = {
      bind(...values: unknown[]) {
        return makeStatement(sql, values);
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        queryCount += 1;
        const row = raw.prepare(sql).get(...(bound as never[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        queryCount += 1;
        const rows = raw.prepare(sql).all(...(bound as never[]));
        return { results: rows as T[], success: true, meta: { duration: 0 } } as D1Result<T>;
      },
      async run(): Promise<D1Result> {
        queryCount += 1;
        const info = raw.prepare(sql).run(...(bound as never[]));
        return {
          results: [],
          success: true,
          meta: {
            duration: 0,
            changes: Number(info.changes),
            last_row_id: Number(info.lastInsertRowid)
          }
        } as D1Result;
      }
    };
    return stmt as unknown as D1PreparedStatement;
  };

  const mockDb = {
    raw,
    get queryCount() {
      return queryCount;
    },
    resetQueryCount() {
      queryCount = 0;
    },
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
  if (applyMigrations) {
    authCookies.set(mockDb, makeTestSessionCookie());
  }
  return mockDb;
}

function makeEnv(db: MockD1): Bindings {
  return {
    DB: db,
    APP_ENV: 'test',
    APP_VERSION: '0.6.0',
    DATABASE_LABEL: 'cloudflare-d1:payvault-db',
    ...TEST_AUTH_ENV,
    ASSETS: {
      fetch: async () => new Response('<html><body>SPA</body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
    } as unknown as Fetcher
  };
}

function jsonReq(method: string, body: unknown, extraHeaders?: Record<string, string>): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body)
  };
}

describe('PayVault Worker API (M1 + M2 parity)', () => {
  it('returns health, security headers, correlation ID, and SPA fallback', async () => {
    const env = makeEnv(createMemoryD1());
    const health = await app.request('/api/health', { headers: { 'X-Request-Id': 'req-123' } }, env);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok' });
    expect(health.headers.get('X-Request-Id')).toBe('req-123');
    expect(health.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(health.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(health.headers.get('X-Frame-Options')).toBe('DENY');
    expect(health.headers.get('Cache-Control')).toBe('no-store');
    expect(health.headers.get('Content-Security-Policy')).toContain("default-src 'self'");

    const badReqId = await app.request('/api/health', { headers: { 'X-Request-Id': 'bad id with spaces!' } }, env);
    expect(badReqId.headers.get('X-Request-Id')).toMatch(/^[0-9a-f-]{36}$/);

    const huge = await app.request(
      '/api/clients',
      jsonReq('POST', { name: 'x'.repeat(70000), phone: '9876543210' }),
      env
    );
    expect(huge.status).toBe(413);
    expect(((await huge.json()) as { error: { code: string } }).error.code).toBe('PAYLOAD_TOO_LARGE');

    const hugeHeader = await app.request(
      '/api/clients',
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': '70000' }, body: '{}' },
      env
    );
    expect(hugeHeader.status).toBe(413);

    const plainText = await app.request(
      '/api/clients',
      { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ name: 'Alice' }) },
      env
    );
    expect(plainText.status).toBe(415);

    const crossOrigin = await app.request(
      '/api/clients',
      jsonReq('POST', { name: 'Alice' }, { Origin: 'https://evil.example' }),
      env
    );
    expect(crossOrigin.status).toBe(403);

    const crossSite = await app.request(
      '/api/clients',
      jsonReq('POST', { name: 'Alice' }, { 'Sec-Fetch-Site': 'cross-site' }),
      env
    );
    expect(crossSite.status).toBe(403);

    const headersFile = readFileSync(fileURLToPath(new URL('../frontend/public/_headers', import.meta.url)), 'utf8');
    expect(headersFile).toContain('Content-Security-Policy:');
    expect(headersFile).toContain('X-Frame-Options: DENY');
    expect(headersFile).toContain('X-Content-Type-Options: nosniff');
    expect(headersFile).toContain('Referrer-Policy: strict-origin-when-cross-origin');

    const missingApi = await app.request('/api/does-not-exist', {}, env);
    expect(missingApi.status).toBe(404);
    expect(await missingApi.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'API endpoint not found' } });

    const spa = await app.request('/clients/abc', {}, env);
    expect(spa.status).toBe(200);
    expect(await spa.text()).toContain('SPA');
  });

  it('returns default AppInfo and strictly validates theme without trimming', async () => {
    const env = makeEnv(createMemoryD1());
    const infoRes = await app.request('/api/app-info', {}, env);
    expect(infoRes.status).toBe(200);
    const info = (await infoRes.json()) as AppInfo;
    expect(info).toEqual({
      name: 'PayVault',
      version: '0.6.0',
      schemaVersion: 10,
      databasePath: 'cloudflare-d1:payvault-db',
      theme: 'dark'
    });

    const themeRes = await app.request('/api/settings/theme', {}, env);
    expect(await themeRes.json()).toEqual({ theme: 'dark' });

    const setLight = await app.request('/api/settings/theme', jsonReq('PUT', { theme: 'light' }), env);
    expect(setLight.status).toBe(200);
    expect(await setLight.json()).toEqual({ theme: 'light' });

    for (const bad of ['system', 'DARK', 'Light', 'dark ', ' light', 'dark\n', '']) {
      const res = await app.request('/api/settings/theme', jsonReq('PUT', { theme: bad }), env);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe('INVALID_THEME');
      expect(body.error.message).toBe('theme must be "dark" or "light"');
    }

    const after = await app.request('/api/settings/theme', {}, env);
    expect(await after.json()).toEqual({ theme: 'light' });
  });

  it('supports simple client CRUD, strict schema, phone search, LIKE escaping, pagination clamping, and query budget', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);

    // Verify migration 0007 dropped legacy contact_name, email, and notes columns from clients.
    const clientColumns = (db.raw.prepare('PRAGMA table_info(clients)').all() as Array<{ name: string }>).map(
      (col) => col.name
    );
    expect(clientColumns).toContain('name');
    expect(clientColumns).toContain('phone');
    expect(clientColumns).not.toContain('contact_name');
    expect(clientColumns).not.toContain('email');
    expect(clientColumns).not.toContain('notes');

    // Reject missing phone key, blank name, and control characters on POST /api/clients.
    for (const badBody of [
      { name: 'Alice' },
      { name: '   ', phone: '+91 9000000001' },
      { name: 'Alice\nBob', phone: '+91 9000000001' },
      { name: 'Alice', phone: '+91\x009000000001' },
      { name: 'Alice\t', phone: '+91 9000000001' }
    ]) {
      const badRes = await app.request('/api/clients', jsonReq('POST', badBody), env);
      expect(badRes.status).toBe(400);
    }

    const missingPhone = await app.request(
      '/api/clients',
      jsonReq('POST', { name: 'Alice', phone: '   ' }),
      env
    );
    expect(missingPhone.status).toBe(400);
    expect(((await missingPhone.json()) as { error: { message: string } }).error.message).toBe(
      'invalid input: mobile number is required'
    );

    const extraField = await app.request(
      '/api/clients',
      jsonReq('POST', { name: 'Alice', phone: '+91 9000000001', email: 'a@b.com' }),
      env
    );
    expect(extraField.status).toBe(400);

    const legacyContact = await app.request(
      '/api/clients',
      jsonReq('POST', { name: 'Alice', phone: '+91 9000000001', contactName: 'Lead' }),
      env
    );
    expect(legacyContact.status).toBe(400);

    const legacyNotes = await app.request(
      '/api/clients',
      jsonReq('POST', { name: 'Alice', phone: '+91 9000000001', notes: 'hi' }),
      env
    );
    expect(legacyNotes.status).toBe(400);

    const createdRes = await app.request(
      '/api/clients',
      jsonReq('POST', {
        name: '  Special 100%_Name  ',
        phone: '  +91 9876543210  '
      }),
      env
    );
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as Client;
    expect(created.name).toBe('Special 100%_Name');
    expect(created.phone).toBe('+91 9876543210');
    expect(created.status).toBe('active');
    expect(created.id).toMatch(/^[0-9a-f]{32}$/);
    expect('contactName' in created).toBe(false);
    expect('email' in created).toBe(false);
    expect('notes' in created).toBe(false);

    await app.request(
      '/api/clients',
      jsonReq('POST', { name: 'Special 1000XName', phone: '+91 9111122222' }),
      env
    );

    db.resetQueryCount();
    const searchRes = await app.request('/api/clients?search=100%25_&status=active&limit=500&offset=-10', {}, env);
    expect(searchRes.status).toBe(200);
    const page = (await searchRes.json()) as ClientPage;
    // 1 auth session lookup + 2 client list queries (count + page) <= 3.
    expect(db.queryCount).toBeLessThanOrEqual(3);
    expect(page.limit).toBe(100);
    expect(page.offset).toBe(0);
    expect(page.total).toBe(1);
    expect(page.items[0]?.id).toBe(created.id);

    const phoneSearch = (await (
      await app.request('/api/clients?search=987654&status=all', {}, env)
    ).json()) as ClientPage;
    expect(phoneSearch.total).toBe(1);
    expect(phoneSearch.items[0]?.id).toBe(created.id);

    const emptyRes = await app.request('/api/clients?search=no-such-client', {}, env);
    const emptyPage = (await emptyRes.json()) as ClientPage;
    expect(emptyPage.items).toEqual([]);
    expect(emptyPage.total).toBe(0);

    const normRes = await app.request(
      '/api/clients',
      jsonReq('POST', { name: 'Norm Phone Co', phone: '09876543210' }),
      env
    );
    expect(normRes.status).toBe(201);
    expect(((await normRes.json()) as Client).phone).toBe('+91 9876543210');

    const intlRes = await app.request(
      '/api/clients',
      jsonReq('POST', { name: 'Intl Phone Co', phone: '+44 7700 900077' }),
      env
    );
    expect(intlRes.status).toBe(201);
    expect(((await intlRes.json()) as Client).phone).toBe('+44 7700 900077');

    const archRes = await app.request(
      `/api/clients/${created.id}/status`,
      jsonReq('PATCH', { status: 'archived' }),
      env
    );
    expect(archRes.status).toBe(200);
    expect(((await archRes.json()) as Client).status).toBe('archived');

    const badStatus = await app.request('/api/clients?status=deleted', {}, env);
    expect(badStatus.status).toBe(400);

    for (const badPut of [
      { name: 'Path\\Name', phone: '999', notes: 'nope' },
      { name: 'Path\\Name', phone: '999', email: 'nope@example.com' },
      { name: 'Path\\Name', phone: '999', contactName: 'nope' },
      { name: 'Path\\Name', phone: '   ' },
      { name: 'Path\\Name' },
      { name: 'Bad\nName', phone: '999' },
      { name: 'Path\\Name', phone: '999\x00' }
    ]) {
      const rejectPut = await app.request(`/api/clients/${created.id}`, jsonReq('PUT', badPut), env);
      expect(rejectPut.status).toBe(400);
    }

    const fetched = (await (await app.request(`/api/clients/${created.id}`, {}, env)).json()) as Client;
    expect(fetched.id).toBe(created.id);
    const updatedClient = (await (
      await app.request(
        `/api/clients/${created.id}`,
        jsonReq('PUT', { name: 'Path\\Name', phone: '999' }),
        env
      )
    ).json()) as Client;
    expect(updatedClient.name).toBe('Path\\Name');
    expect(updatedClient.phone).toBe('999');
    expect(updatedClient.status).toBe('archived');

    // Literal backslash LIKE escaping test.
    const slashSearch = (await (
      await app.request('/api/clients?search=Path%5CName&status=all', {}, env)
    ).json()) as ClientPage;
    expect(slashSearch.total).toBe(1);
    expect(slashSearch.items[0]?.id).toBe(created.id);

    // >100 rows clamping, default limit=25, and COLLATE NOCASE + id ordering.
    const batchStmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 105; i++) {
      const label = `ZClient-${String(i).padStart(3, '0')}`;
      batchStmts.push(
        db
          .prepare(
            "INSERT INTO clients (id, name, phone, status, created_at, updated_at) VALUES (?, ?, ?, 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
          )
          .bind(`bulk-${String(i).padStart(3, '0')}`, i % 2 === 0 ? label.toLowerCase() : label, `90000${String(i).padStart(5, '0')}`)
      );
    }
    await db.batch(batchStmts);

    const defaultPage = (await (await app.request('/api/clients?limit=0&offset=-5', {}, env)).json()) as ClientPage;
    expect(defaultPage.limit).toBe(25);
    expect(defaultPage.offset).toBe(0);
    expect(defaultPage.items.length).toBe(25);

    const maxPage = (await (await app.request('/api/clients?limit=500', {}, env)).json()) as ClientPage;
    expect(maxPage.limit).toBe(100);
    expect(maxPage.items.length).toBe(100);
    expect(maxPage.total).toBe(109);
    const names = maxPage.items.map((c) => c.name.toLowerCase());
    expect(names).toEqual([...names].sort());

    const unsafeOffset = await app.request('/api/clients?offset=1e20', {}, env);
    expect(unsafeOffset.status).toBe(400);

    // Concurrent distinct-client create/edit isolation.
    const [pc1, pc2] = await Promise.all([
      app.request('/api/clients', jsonReq('POST', { name: 'Parallel A', phone: '+91 8000000001' }), env).then((r) => r.json() as Promise<Client>),
      app.request('/api/clients', jsonReq('POST', { name: 'Parallel B', phone: '+91 8000000002' }), env).then((r) => r.json() as Promise<Client>)
    ]);
    await Promise.all([
      app.request(`/api/clients/${pc1.id}`, jsonReq('PUT', { name: 'Parallel A Edited', phone: '+91 8000000011' }), env),
      app.request(`/api/clients/${pc2.id}`, jsonReq('PUT', { name: 'Parallel B Edited', phone: '+91 8000000022' }), env)
    ]);
    const [checkA, checkB] = await Promise.all([
      app.request(`/api/clients/${pc1.id}`, {}, env).then((r) => r.json() as Promise<Client>),
      app.request(`/api/clients/${pc2.id}`, {}, env).then((r) => r.json() as Promise<Client>)
    ]);
    expect(checkA).toMatchObject({ name: 'Parallel A Edited', phone: '+91 8000000011' });
    expect(checkB).toMatchObject({ name: 'Parallel B Edited', phone: '+91 8000000022' });

    // Long search strings (up to MAX_NAME_LEN) including LIKE wildcards must not trigger SQLite LIKE errors.
    const longZeroSearch = await app.request(`/api/clients?search=${'0'.repeat(160)}&status=all&limit=25&offset=0`, {}, env);
    expect(longZeroSearch.status).toBe(200);
    expect(((await longZeroSearch.json()) as ClientPage).total).toBe(0);

    const longPercentSearch = await app.request(`/api/clients?search=${'%25'.repeat(160)}&status=all`, {}, env);
    expect(longPercentSearch.status).toBe(200);
    expect(((await longPercentSearch.json()) as ClientPage).total).toBe(0);
  });

  it('enforces service ownership, atomic client existence check, and status reason clearing', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);

    const missingCreate = await app.request(
      '/api/services',
      jsonReq('POST', { clientId: 'missing-id', name: 'Hosting', description: '' }),
      env
    );
    expect(missingCreate.status).toBe(404);
    expect(((await missingCreate.json()) as { error: { code: string } }).error.code).toBe('NOT_FOUND');

    const missingList = await app.request('/api/services?clientId=missing-id', {}, env);
    expect(missingList.status).toBe(404);

    const c1 = (await (
      await app.request(
        '/api/clients',
        jsonReq('POST', { name: 'Client One', phone: '+91 9000011111' }),
        env
      )
    ).json()) as Client;

    const c2 = (await (
      await app.request(
        '/api/clients',
        jsonReq('POST', { name: 'Client Two', phone: '+91 9000022222' }),
        env
      )
    ).json()) as Client;

    const svc = (await (
      await app.request(
        '/api/services',
        jsonReq('POST', { clientId: c1.id, name: 'API Hosting', description: 'prod' }),
        env
      )
    ).json()) as Service;
    expect(svc.status).toBe('active');
    expect(svc.restrictionReason).toBe('');
    expect(svc.restrictedAt).toBe('');

    const upd = (await (
      await app.request(
        `/api/services/${svc.id}`,
        jsonReq('PUT', { clientId: c2.id, name: 'API Hosting Pro', description: 'updated' }),
        env
      )
    ).json()) as Service;
    expect(upd.clientId).toBe(c1.id);
    expect(upd.name).toBe('API Hosting Pro');
    expect(upd.description).toBe('updated');

    const restricted = (await (
      await app.request(
        `/api/services/${svc.id}/status`,
        jsonReq('PATCH', { status: 'restricted', reason: '  overdue  ' }),
        env
      )
    ).json()) as Service;
    expect(restricted.status).toBe('restricted');
    expect(restricted.restrictionReason).toBe('overdue');
    expect(restricted.restrictedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    const inactivated = (await (
      await app.request(
        `/api/services/${svc.id}/status`,
        jsonReq('PATCH', { status: 'inactive', reason: 'clear me too' }),
        env
      )
    ).json()) as Service;
    expect(inactivated.status).toBe('inactive');
    expect(inactivated.restrictionReason).toBe('');
    expect(inactivated.restrictedAt).toBe('');

    const reactivated = (await (
      await app.request(
        `/api/services/${svc.id}/status`,
        jsonReq('PATCH', { status: 'active', reason: 'should clear' }),
        env
      )
    ).json()) as Service;
    expect(reactivated.status).toBe('active');
    expect(reactivated.restrictionReason).toBe('');
    expect(reactivated.restrictedAt).toBe('');

    // Concurrent distinct-client isolation test (no shared mutable state bleed).
    await Promise.all([
      app.request('/api/services', jsonReq('POST', { clientId: c1.id, name: 'S-One', description: '' }), env),
      app.request('/api/services', jsonReq('POST', { clientId: c2.id, name: 'S-Two', description: '' }), env)
    ]);
    const [p1, p2] = await Promise.all([
      app.request(`/api/services?clientId=${c1.id}`, {}, env).then((r) => r.json() as Promise<ServicePage>),
      app.request(`/api/services?clientId=${c2.id}`, {}, env).then((r) => r.json() as Promise<ServicePage>)
    ]);
    expect(p1.items.every((i) => i.clientId === c1.id)).toBe(true);
    expect(p2.items.every((i) => i.clientId === c2.id)).toBe(true);
    expect(p2.items.map((i) => i.name)).toEqual(['S-Two']);
  });

  it('returns 405 Method Not Allowed with Allow header for unsupported methods on registered API routes', async () => {
    const env = makeEnv(createMemoryD1());
    const postHealth = await app.request('/api/health', { method: 'POST' }, env);
    expect(postHealth.status).toBe(405);
    expect(postHealth.headers.get('Allow')).toBe('GET');

    const deleteClient = await app.request('/api/clients/abc123', { method: 'DELETE' }, env);
    expect(deleteClient.status).toBe(405);
    expect(deleteClient.headers.get('Allow')).toBe('GET, PUT');

    const unknown = await app.request('/api/does-not-exist', { method: 'DELETE' }, env);
    expect(unknown.status).toBe(404);
  });
});
