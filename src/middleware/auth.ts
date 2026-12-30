import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env';
import {
  DEV_BYPASS_USER,
  isAuthConfigured,
  isDevAuthBypassEnabled,
  parseAllowedEmails,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
  verifySessionJwt
} from '../lib/auth';

const PUBLIC_API_PATHS = new Set([
  '/api/health',
  '/api/app-info',
  '/api/auth/google',
  '/api/auth/callback',
  '/api/auth/me',
  '/api/auth/logout'
]);

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (PUBLIC_API_PATHS.has(c.req.path) || c.req.method === 'OPTIONS') {
    await next();
    return;
  }
  if (isDevAuthBypassEnabled(c.env, c.req.url)) {
    c.set('authUser', DEV_BYPASS_USER);
    await next();
    return;
  }
  if (!isAuthConfigured(c.env)) {
    return c.json(
      { error: { code: 'UNAUTHORIZED', message: 'authentication is not configured' } },
      401
    );
  }
  const cookies = parseCookieHeader(c.req.header('Cookie'));
  const rawToken = cookies.get(SESSION_COOKIE_NAME);
  const allowedEmails = parseAllowedEmails(c.env.ALLOWED_EMAILS);
  const user = await verifySessionJwt(rawToken, c.env.SESSION_SECRET, allowedEmails);
  if (!user) {
    return c.json(
      { error: { code: 'UNAUTHORIZED', message: 'authentication required' } },
      401
    );
  }
  c.set('authUser', user);
  await next();
};
