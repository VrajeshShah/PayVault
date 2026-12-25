import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { DEFAULT_PAGE_LIMIT } from '../lib/db';
import { parseIntQueryParam, parseJsonBody } from '../lib/validation';
import { createClient, getClient, listClients, setClientStatus, updateClient } from '../services/clients';

const clientInputSchema = z.strictObject({
  name: z.string(),
  contactName: z.string().default(''),
  email: z.string().default(''),
  phone: z.string().default(''),
  notes: z.string().default('')
});

const clientStatusSchema = z.strictObject({
  status: z.string()
});

export const clientsRoutes = new Hono<AppEnv>();

clientsRoutes.get('/', async (c) => {
  const page = await listClients(c.env.DB, {
    search: c.req.query('search') ?? '',
    status: c.req.query('status') ?? 'all',
    limit: parseIntQueryParam(c.req.query('limit'), DEFAULT_PAGE_LIMIT),
    offset: parseIntQueryParam(c.req.query('offset'), 0)
  });
  return c.json(page);
});

clientsRoutes.get('/:id', async (c) => {
  const client = await getClient(c.env.DB, c.req.param('id'));
  return c.json(client);
});

clientsRoutes.post('/', async (c) => {
  const body = await parseJsonBody(c.req.raw, clientInputSchema);
  const client = await createClient(c.env.DB, body);
  return c.json(client, 201);
});

clientsRoutes.put('/:id', async (c) => {
  const body = await parseJsonBody(c.req.raw, clientInputSchema);
  const client = await updateClient(c.env.DB, c.req.param('id'), body);
  return c.json(client);
});

clientsRoutes.patch('/:id/status', async (c) => {
  const body = await parseJsonBody(c.req.raw, clientStatusSchema);
  const client = await setClientStatus(c.env.DB, c.req.param('id'), body.status);
  return c.json(client);
});
