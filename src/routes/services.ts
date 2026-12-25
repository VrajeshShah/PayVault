import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { DEFAULT_PAGE_LIMIT } from '../lib/db';
import { parseIntQueryParam, parseJsonBody } from '../lib/validation';
import { createService, listServices, setServiceStatus, updateService } from '../services/services';

const serviceCreateSchema = z.strictObject({
  clientId: z.string(),
  name: z.string(),
  description: z.string().default('')
});

const serviceUpdateSchema = z.strictObject({
  clientId: z.string().max(128).optional(),
  name: z.string(),
  description: z.string().default('')
});

const serviceStatusSchema = z.strictObject({
  status: z.string(),
  reason: z.string().default('')
});

export const servicesRoutes = new Hono<AppEnv>();

servicesRoutes.get('/', async (c) => {
  const page = await listServices(c.env.DB, {
    clientId: c.req.query('clientId') ?? '',
    limit: parseIntQueryParam(c.req.query('limit'), DEFAULT_PAGE_LIMIT),
    offset: parseIntQueryParam(c.req.query('offset'), 0)
  });
  return c.json(page);
});

servicesRoutes.post('/', async (c) => {
  const body = await parseJsonBody(c.req.raw, serviceCreateSchema);
  const service = await createService(c.env.DB, body);
  return c.json(service, 201);
});

servicesRoutes.put('/:id', async (c) => {
  const body = await parseJsonBody(c.req.raw, serviceUpdateSchema);
  const service = await updateService(c.env.DB, c.req.param('id'), body);
  return c.json(service);
});

servicesRoutes.patch('/:id/status', async (c) => {
  const body = await parseJsonBody(c.req.raw, serviceStatusSchema);
  const service = await setServiceStatus(c.env.DB, c.req.param('id'), body.status, body.reason);
  return c.json(service);
});
