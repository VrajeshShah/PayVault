import type { AuthUser, Bindings } from '../env';

export const OAUTH_COOKIE_NAME = 'pv_oauth';
export const SESSION_COOKIE_NAME = 'pv_session';
export const OAUTH_COOKIE_MAX_AGE = 600;
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const OUTBOUND_TIMEOUT_MS = 5000;
const BASE64URL_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;
const MIN_SESSION_SECRET_LENGTH = 32;
const ALLOWED_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface CookieOptions {
  path: string;
  maxAge: number;
  secure: boolean;
}

export interface OAuthStateCookie {
  state: string;
  verifier: string;
  nonce: string;
}

interface JwtHeader {
  alg?: unknown;
  kid?: unknown;
}

interface GoogleIdTokenPayload {
  iss?: unknown;
  aud?: unknown;
  exp?: unknown;
  nbf?: unknown;
  nonce?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  picture?: unknown;
}

interface GoogleJwk extends Omit<JsonWebKey, 'kty'> {
  kid?: unknown;
  kty?: unknown;
}

interface GoogleJwksResponse {
  keys?: unknown;
}

export interface VerifyIdTokenOptions {
  clientId: string;
  expectedNonce: string;
  fetchFn?: typeof fetch;
  nowSec?: number;
}

export interface ExchangeCodeOptions {
  code: string;
  verifier: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  fetchFn?: typeof fetch;
}

export function parseAllowedEmails(raw?: string): Set<string> {
  const result = new Set<string>();
  if (!raw) {
    return result;
  }
  for (const part of raw.split(',')) {
    const email = part.trim().toLowerCase();
    if (email !== '') {
      result.add(email);
    }
  }
  return result;
}

interface SessionJwtPayload {
  sub?: unknown;
  email?: unknown;
  name?: unknown;
  picture?: unknown;
  iat?: unknown;
  exp?: unknown;
}

export const DEV_BYPASS_USER: AuthUser = {
  email: 'dev@localhost',
  name: 'Local Developer',
  picture: ''
};

export function isDevAuthBypassEnabled(
  env: Pick<Bindings, 'DEV_AUTH_BYPASS' | 'APP_ENV'>,
  reqUrl: string
): boolean {
  if (env.DEV_AUTH_BYPASS !== 'true' || env.APP_ENV !== 'development') {
    return false;
  }
  try {
    const { hostname } = new URL(reqUrl);
    return hostname === 'localhost' || hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export function isAuthConfigured(
  env: Pick<Bindings, 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET' | 'SESSION_SECRET' | 'ALLOWED_EMAILS'>
): boolean {
  const clientId = env.GOOGLE_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
  const sessionSecret = env.SESSION_SECRET?.trim() ?? '';
  return (
    clientId !== '' &&
    clientSecret !== '' &&
    sessionSecret.length >= MIN_SESSION_SECRET_LENGTH &&
    parseAllowedEmails(env.ALLOWED_EMAILS).size > 0
  );
}

export function resolveAppOrigin(reqUrl: string, configuredAppUrl?: string): string {
  const candidate = configuredAppUrl?.trim() ?? '';
  if (candidate !== '') {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('APP_URL must use http or https');
    }
    return parsed.origin;
  }
  return new URL(reqUrl).origin;
}

export function isSecureCookieRequest(reqUrl: string, appEnv?: string): boolean {
  if (appEnv?.trim().toLowerCase() === 'production') {
    return true;
  }
  try {
    return new URL(reqUrl).protocol === 'https:';
  } catch {
    return true;
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    throw new Error('invalid base64url input');
  }
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function randomBase64Url(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

async function importSessionHmacKey(secret: string, usages: Array<'sign' | 'verify'>): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret.trim()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    usages
  );
}

export async function signSessionJwt(
  user: AuthUser,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<string> {
  const normalizedSecret = secret.trim();
  if (normalizedSecret.length < MIN_SESSION_SECRET_LENGTH) {
    throw new Error('SESSION_SECRET must be at least 32 characters');
  }
  const email = user.email.trim().toLowerCase();
  const headerB64 = bytesToBase64Url(textEncoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payload: SessionJwtPayload = {
    sub: email,
    email,
    name: user.name.trim().slice(0, 160),
    picture: user.picture.startsWith('https://') ? user.picture.slice(0, 500) : '',
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS
  };
  const payloadB64 = bytesToBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerB64}.${payloadB64}`;
  const key = await importSessionHmacKey(normalizedSecret, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(signingInput));
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

function validateSessionPayload(
  payload: SessionJwtPayload,
  allowedEmails: Set<string>,
  nowSec: number
): AuthUser | null {
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
    return null;
  }
  if (payload.iat !== undefined && (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + 60)) {
    return null;
  }
  if (typeof payload.email !== 'string') {
    return null;
  }
  const email = payload.email.trim().toLowerCase();
  if (email === '' || !allowedEmails.has(email)) {
    return null;
  }
  const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, 160) : '';
  const rawPicture = typeof payload.picture === 'string' ? payload.picture.trim().slice(0, 500) : '';
  return { email, name, picture: rawPicture.startsWith('https://') ? rawPicture : '' };
}

export async function verifySessionJwt(
  token: string | undefined,
  secret: string | undefined,
  allowedEmails: Set<string>,
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<AuthUser | null> {
  if (typeof token !== 'string' || typeof secret !== 'string' || secret.trim().length < MIN_SESSION_SECRET_LENGTH) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }
  try {
    const [headerB64, payloadB64, signatureB64] = parts;
    if (decodeJwtJson<JwtHeader>(headerB64).alg !== 'HS256') {
      return null;
    }
    const key = await importSessionHmacKey(secret, ['verify']);
    const sigBytes = base64UrlToBytes(signatureB64);
    const valid = await crypto.subtle.verify('HMAC', key, sigBytes, textEncoder.encode(`${headerB64}.${payloadB64}`));
    if (!valid) {
      return null;
    }
    return validateSessionPayload(decodeJwtJson<SessionJwtPayload>(payloadB64), allowedEmails, nowSec);
  } catch {
    return null;
  }
}

export async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
  return bytesToBase64Url(new Uint8Array(digest));
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bytesA = textEncoder.encode(a);
  const bytesB = textEncoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    const byteA = i < bytesA.length ? bytesA[i] : 0;
    const byteB = i < bytesB.length ? bytesB[i] : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

export function parseCookieHeader(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) {
    return cookies;
  }
  for (const segment of header.split(';')) {
    const eqIdx = segment.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }
    const key = segment.slice(0, eqIdx).trim();
    const value = segment.slice(eqIdx + 1).trim();
    if (key !== '' && !cookies.has(key)) {
      cookies.set(key, value);
    }
  }
  return cookies;
}

export function buildCookie(name: string, value: string, options: CookieOptions): string {
  const parts = [
    `${name}=${value}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAge}`,
    'HttpOnly',
    'SameSite=Lax'
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function parseOAuthStateCookie(raw: string | undefined): OAuthStateCookie | null {
  if (!raw) {
    return null;
  }
  const parts = raw.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [state, verifier, nonce] = parts;
  if (!BASE64URL_TOKEN_RE.test(state) || !BASE64URL_TOKEN_RE.test(verifier) || !BASE64URL_TOKEN_RE.test(nonce)) {
    return null;
  }
  return { state, verifier, nonce };
}

export function buildGoogleAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}): string {
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

export async function exchangeGoogleCode(options: ExchangeCodeOptions): Promise<string> {
  const fetchFn = options.fetchFn ?? fetch;
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: options.code,
    redirect_uri: options.redirectUri,
    client_id: options.clientId,
    client_secret: options.clientSecret,
    code_verifier: options.verifier
  });
  const res = await fetchFn(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS)
  });
  if (!res.ok) {
    throw new Error('token exchange failed');
  }
  const data = (await res.json()) as { id_token?: unknown };
  if (typeof data.id_token !== 'string' || data.id_token.trim() === '') {
    throw new Error('token response missing id_token');
  }
  return data.id_token;
}

function decodeJwtJson<T>(segment: string): T {
  const decoded = textDecoder.decode(base64UrlToBytes(segment));
  return JSON.parse(decoded) as T;
}

async function fetchGoogleJwk(kid: string, fetchFn: typeof fetch): Promise<JsonWebKey> {
  const res = await fetchFn(GOOGLE_JWKS_URL, {
    method: 'GET',
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS)
  });
  if (!res.ok) {
    throw new Error('jwks fetch failed');
  }
  const data = (await res.json()) as GoogleJwksResponse;
  if (!Array.isArray(data.keys)) {
    throw new Error('invalid jwks payload');
  }
  const match = data.keys.find((entry): entry is GoogleJwk => {
    if (!entry || typeof entry !== 'object') {
      return false;
    }
    const jwk = entry as GoogleJwk;
    return jwk.kid === kid && jwk.kty === 'RSA' && typeof jwk.n === 'string' && typeof jwk.e === 'string';
  });
  if (!match) {
    throw new Error('matching jwk not found');
  }
  return {
    kty: 'RSA',
    n: match.n as string,
    e: match.e as string,
    alg: 'RS256',
    ext: true
  };
}

function assertValidTokenTiming(payload: GoogleIdTokenPayload, nowSec: number): void {
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
    throw new Error('token expired');
  }
  if (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf) || payload.nbf > nowSec)) {
    throw new Error('token not yet valid');
  }
}

function normalizeTokenProfile(payload: GoogleIdTokenPayload): AuthUser {
  if (payload.email_verified !== true || typeof payload.email !== 'string') {
    throw new Error('email not verified');
  }
  const email = payload.email.trim().toLowerCase();
  if (email === '') {
    throw new Error('email missing');
  }
  const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, 160) : '';
  const rawPicture = typeof payload.picture === 'string' ? payload.picture.trim().slice(0, 500) : '';
  const picture = rawPicture.startsWith('https://') ? rawPicture : '';
  return { email, name, picture };
}

function validateIdTokenClaims(
  payload: GoogleIdTokenPayload,
  clientId: string,
  expectedNonce: string,
  nowSec: number
): AuthUser {
  if (typeof payload.iss !== 'string' || !ALLOWED_ISSUERS.has(payload.iss)) {
    throw new Error('invalid token issuer');
  }
  if (payload.aud !== clientId) {
    throw new Error('invalid token audience');
  }
  assertValidTokenTiming(payload, nowSec);
  if (typeof payload.nonce !== 'string' || !constantTimeEqual(payload.nonce, expectedNonce)) {
    throw new Error('invalid token nonce');
  }
  return normalizeTokenProfile(payload);
}

export async function verifyGoogleIdToken(idToken: string, options: VerifyIdTokenOptions): Promise<AuthUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('malformed id token');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeJwtJson<JwtHeader>(headerB64);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.trim() === '') {
    throw new Error('unsupported token header');
  }

  const jwk = await fetchGoogleJwk(header.kid, options.fetchFn ?? fetch);
  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signatureBytes = base64UrlToBytes(signatureB64);
  const signingInput = textEncoder.encode(`${headerB64}.${payloadB64}`);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signatureBytes, signingInput);
  if (!valid) {
    throw new Error('invalid token signature');
  }

  const payload = decodeJwtJson<GoogleIdTokenPayload>(payloadB64);
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  return validateIdTokenClaims(payload, options.clientId, options.expectedNonce, nowSec);
}
