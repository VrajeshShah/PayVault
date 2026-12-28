import { Hono } from 'hono';
import type { AppEnv } from './env';
import { requireAuth } from './middleware/auth';
import { handleAppError } from './middleware/errors';
import { agreementsRoutes } from './routes/agreements';
import { appInfoRoutes } from './routes/appInfo';
import { authRoutes } from './routes/auth';
import { catalogRoutes } from './routes/catalog';
import { clientsRoutes } from './routes/clients';
import { estimatesRoutes } from './routes/estimates';
import { healthRoutes } from './routes/health';
import { overviewRoutes } from './routes/overview';
import { paymentsRoutes } from './routes/payments';
import { servicesRoutes } from './routes/services';
import { settingsRoutes } from './routes/settings';

const SECURITY_HEADERS: ReadonlyArray<[string, string]> = [
  ['X-Content-Type-Options', 'nosniff'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  ['X-Frame-Options', 'DENY'],
  [
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  ]
];

const REQUEST_ID_RE = /^[a-zA-Z0-9._-]{1,128}$/;

const ROUTE_ALLOWED_METHODS: ReadonlyArray<[RegExp, string]> = [
  [/^\/api\/health$/, 'GET'],
  [/^\/api\/app-info$/, 'GET'],
  [/^\/api\/auth\/google$/, 'GET'],
  [/^\/api\/auth\/callback$/, 'GET'],
  [/^\/api\/auth\/me$/, 'GET'],
  [/^\/api\/auth\/logout$/, 'POST'],
  [/^\/api\/overview$/, 'GET'],
  [/^\/api\/settings\/theme$/, 'GET, PUT'],
  [/^\/api\/settings\/business$/, 'GET, PUT'],
  [/^\/api\/catalog$/, 'GET, POST'],
  [/^\/api\/catalog\/[^/]+$/, 'PUT'],
  [/^\/api\/catalog\/[^/]+\/status$/, 'PATCH'],
  [/^\/api\/clients$/, 'GET, POST'],
  [/^\/api\/clients\/[^/]+$/, 'GET, PUT'],
  [/^\/api\/clients\/[^/]+\/status$/, 'PATCH'],
  [/^\/api\/clients\/[^/]+\/block$/, 'POST'],
  [/^\/api\/clients\/[^/]+\/unblock$/, 'POST'],
  [/^\/api\/clients\/[^/]+\/extend$/, 'POST'],
  [/^\/api\/services$/, 'GET, POST'],
  [/^\/api\/services\/[^/]+$/, 'PUT'],
  [/^\/api\/services\/[^/]+\/status$/, 'PATCH'],
  [/^\/api\/estimates$/, 'GET, POST'],
  [/^\/api\/estimates\/[^/]+$/, 'GET, PUT'],
  [/^\/api\/estimates\/[^/]+\/status$/, 'PATCH'],
  [/^\/api\/agreements$/, 'GET, POST'],
  [/^\/api\/payments\/obligations$/, 'GET, POST'],
  [/^\/api\/payments\/obligations\/[^/]+\/extend$/, 'POST'],
  [/^\/api\/payments\/transactions$/, 'GET, POST'],
  [/^\/api\/payments\/transactions\/[^/]+\/void$/, 'POST']
];

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isCrossSiteRequest(
  reqUrl: string,
  fetchSiteHeader: string | undefined,
  originHeader: string | undefined
): boolean {
  const fetchSite = fetchSiteHeader?.trim().toLowerCase() ?? '';
  if (fetchSite === 'cross-site') {
    return true;
  }
  const rawOrigin = originHeader?.trim() ?? '';
  if (rawOrigin === '') {
    return false;
  }
  try {
    return new URL(rawOrigin).origin !== new URL(reqUrl).origin;
  } catch {
    return true;
  }
}

export const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  const rawReqId = c.req.header('X-Request-Id')?.trim() ?? '';
  const requestId = REQUEST_ID_RE.test(rawReqId) ? rawReqId : crypto.randomUUID();
  c.set('requestId', requestId);
  await next();
  c.header('X-Request-Id', requestId);
  for (const [name, value] of SECURITY_HEADERS) {
    c.header(name, value);
  }
  if (c.req.path.startsWith('/api/')) {
    c.header('Cache-Control', 'no-store');
  }
});

app.use('/api/*', async (c, next) => {
  const reqPath = c.req.path;
  for (const [pattern, allow] of ROUTE_ALLOWED_METHODS) {
    if (pattern.test(reqPath)) {
      const allowedList = allow.split(', ');
      if (!allowedList.includes(c.req.method) && c.req.method !== 'OPTIONS') {
        c.header('Allow', allow);
        return c.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'method not allowed' } }, 405);
      }
      break;
    }
  }
  if (
    STATE_CHANGING_METHODS.has(c.req.method) &&
    isCrossSiteRequest(c.req.url, c.req.header('Sec-Fetch-Site'), c.req.header('Origin'))
  ) {
    return c.json({ error: { code: 'FORBIDDEN', message: 'cross-origin request blocked' } }, 403);
  }
  await next();
});

app.use('/api/*', requireAuth);

app.onError(handleAppError);

app.route('/api/health', healthRoutes);
app.route('/api/app-info', appInfoRoutes);
app.route('/api/auth', authRoutes);
app.route('/api/settings', settingsRoutes);
app.route('/api/catalog', catalogRoutes);
app.route('/api/clients', clientsRoutes);
app.route('/api/services', servicesRoutes);
app.route('/api/estimates', estimatesRoutes);
app.use('/api/agreements', async (c, next) => {
  await next();
  c.header('Deprecation', 'true');
});
app.route('/api/agreements', agreementsRoutes);
app.route('/api/payments', paymentsRoutes);
app.route('/api/overview', overviewRoutes);

app.all('/api/*', (c) => {
  return c.json({ error: { code: 'NOT_FOUND', message: 'API endpoint not found' } }, 404);
});

app.get('*', async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.json({ error: { code: 'NOT_FOUND', message: 'Static assets binding unavailable' } }, 404);
});

export default app;
