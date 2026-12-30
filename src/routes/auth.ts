import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, AuthUser } from '../env';
import {
  buildCookie,
  buildGoogleAuthUrl,
  constantTimeEqual,
  DEV_BYPASS_USER,
  exchangeGoogleCode,
  isAuthConfigured,
  isDevAuthBypassEnabled,
  isSecureCookieRequest,
  OAUTH_COOKIE_MAX_AGE,
  OAUTH_COOKIE_NAME,
  parseAllowedEmails,
  parseCookieHeader,
  parseOAuthStateCookie,
  randomBase64Url,
  resolveAppOrigin,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  sha256Base64Url,
  signSessionJwt,
  verifyGoogleIdToken,
  verifySessionJwt
} from '../lib/auth';
import { parseJsonBody } from '../lib/validation';

const logoutSchema = z.strictObject({});

function clearOAuthCookie(reqUrl: string, appEnv?: string): string {
  return buildCookie(OAUTH_COOKIE_NAME, '', {
    path: '/api/auth',
    maxAge: 0,
    secure: isSecureCookieRequest(reqUrl, appEnv)
  });
}

function clearSessionCookie(reqUrl: string, appEnv?: string): string {
  return buildCookie(SESSION_COOKIE_NAME, '', {
    path: '/',
    maxAge: 0,
    secure: isSecureCookieRequest(reqUrl, appEnv)
  });
}

function redirectWithAuthError(reqUrl: string, appEnv: string | undefined, code: string): Response {
  const headers = new Headers({
    Location: `/?auth_error=${encodeURIComponent(code)}`,
    'Set-Cookie': clearOAuthCookie(reqUrl, appEnv)
  });
  return new Response(null, { status: 302, headers });
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.get('/google', async (c) => {
  if (!isAuthConfigured(c.env)) {
    return redirectWithAuthError(c.req.url, c.env.APP_ENV, 'not_configured');
  }
  let redirectUri: string;
  try {
    redirectUri = `${resolveAppOrigin(c.req.url, c.env.APP_URL)}/api/auth/callback`;
  } catch {
    return redirectWithAuthError(c.req.url, c.env.APP_ENV, 'not_configured');
  }
  const state = randomBase64Url(32);
  const verifier = randomBase64Url(32);
  const nonce = randomBase64Url(16);
  const codeChallenge = await sha256Base64Url(verifier);
  const cookieVal = `${state}.${verifier}.${nonce}`;
  const oauthCookie = buildCookie(OAUTH_COOKIE_NAME, cookieVal, {
    path: '/api/auth',
    maxAge: OAUTH_COOKIE_MAX_AGE,
    secure: isSecureCookieRequest(c.req.url, c.env.APP_ENV)
  });
  const location = buildGoogleAuthUrl({
    clientId: c.env.GOOGLE_CLIENT_ID!.trim(),
    redirectUri,
    state,
    nonce,
    codeChallenge
  });
  c.header('Set-Cookie', oauthCookie);
  return c.redirect(location, 302);
});

authRoutes.get('/callback', async (c) => {
  const reqUrl = c.req.url;
  const appEnv = c.env.APP_ENV;
  if (c.req.query('error')) {
    return redirectWithAuthError(reqUrl, appEnv, 'cancelled');
  }
  if (!isAuthConfigured(c.env)) {
    return redirectWithAuthError(reqUrl, appEnv, 'not_configured');
  }

  const cookies = parseCookieHeader(c.req.header('Cookie'));
  const oauthState = parseOAuthStateCookie(cookies.get(OAUTH_COOKIE_NAME));
  const queryState = c.req.query('state') ?? '';
  const code = c.req.query('code') ?? '';
  if (!oauthState || code.trim() === '' || !constantTimeEqual(queryState, oauthState.state)) {
    return redirectWithAuthError(reqUrl, appEnv, 'invalid_state');
  }

  let verifiedUser: AuthUser;
  try {
    const redirectUri = `${resolveAppOrigin(reqUrl, c.env.APP_URL)}/api/auth/callback`;
    const clientId = c.env.GOOGLE_CLIENT_ID!.trim();
    const idToken = await exchangeGoogleCode({
      code,
      verifier: oauthState.verifier,
      redirectUri,
      clientId,
      clientSecret: c.env.GOOGLE_CLIENT_SECRET!.trim()
    });
    verifiedUser = await verifyGoogleIdToken(idToken, {
      clientId,
      expectedNonce: oauthState.nonce
    });
  } catch {
    console.warn(JSON.stringify({ level: 'warn', requestId: c.get('requestId') ?? '', event: 'oauth_verification_failed' }));
    return redirectWithAuthError(reqUrl, appEnv, 'oauth_failed');
  }

  const allowedEmails = parseAllowedEmails(c.env.ALLOWED_EMAILS);
  if (!allowedEmails.has(verifiedUser.email)) {
    return redirectWithAuthError(reqUrl, appEnv, 'access_denied');
  }

  const sessionJwt = await signSessionJwt(verifiedUser, c.env.SESSION_SECRET!);
  const secure = isSecureCookieRequest(reqUrl, appEnv);
  const headers = new Headers({ Location: '/' });
  headers.append('Set-Cookie', clearOAuthCookie(reqUrl, appEnv));
  headers.append(
    'Set-Cookie',
    buildCookie(SESSION_COOKIE_NAME, sessionJwt, {
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
      secure
    })
  );
  return new Response(null, { status: 302, headers });
});

authRoutes.get('/me', async (c) => {
  if (isDevAuthBypassEnabled(c.env, c.req.url)) {
    return c.json({ authenticated: true, configured: true, user: DEV_BYPASS_USER });
  }
  const configured = isAuthConfigured(c.env);
  if (!configured) {
    return c.json({ authenticated: false, configured: false, user: null });
  }
  const cookies = parseCookieHeader(c.req.header('Cookie'));
  const rawToken = cookies.get(SESSION_COOKIE_NAME);
  const allowedEmails = parseAllowedEmails(c.env.ALLOWED_EMAILS);
  const user = await verifySessionJwt(rawToken, c.env.SESSION_SECRET, allowedEmails);
  if (!user) {
    return c.json({ authenticated: false, configured: true, user: null });
  }
  return c.json({ authenticated: true, configured: true, user });
});

authRoutes.post('/logout', async (c) => {
  await parseJsonBody(c.req.raw, logoutSchema);
  c.header('Set-Cookie', clearSessionCookie(c.req.url, c.env.APP_ENV));
  return c.json({ ok: true });
});
