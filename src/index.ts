import { Hono } from 'hono';
import type { AppEnv } from './env';
import { handleAppError } from './middleware/errors';
import { appInfoRoutes } from './routes/appInfo';
import { clientsRoutes } from './routes/clients';
import { healthRoutes } from './routes/health';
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

app.onError(handleAppError);

app.route('/api/health', healthRoutes);
app.route('/api/app-info', appInfoRoutes);
app.route('/api/settings', settingsRoutes);
app.route('/api/clients', clientsRoutes);
app.route('/api/services', servicesRoutes);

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
