import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { DEFAULT_PAGE_LIMIT } from '../lib/db';
import { parseIntQueryParam, parseJsonBody } from '../lib/validation';
import {
  blockClient,
  createClient,
  extendClient,
  getClient,
  listClients,
  setClientStatus,
  unblockClient,
  updateClient
} from '../services/clients';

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

const blockClientSchema = z.strictObject({
  reason: z.string().optional().default('')
});

const unblockClientSchema = z.strictObject({
  payment: z
    .strictObject({
      method: z.enum(['upi', 'cash', 'bank_transfer', 'other']),
      reference: z.string().optional().default(''),
      paidOn: z.string().optional(),
      notes: z.string().optional().default('')
    })
    .optional()
});

const extendClientSchema = z.strictObject({
  newDueDate: z.string(),
  reason: z.string().optional().default('')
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

clientsRoutes.post('/:id/block', async (c) => {
  const body = await parseJsonBody(c.req.raw, blockClientSchema);
  const client = await blockClient(c.env.DB, c.req.param('id'), body.reason);
  return c.json(client);
});

clientsRoutes.post('/:id/unblock', async (c) => {
  const body = await parseJsonBody(c.req.raw, unblockClientSchema);
  const result = await unblockClient(c.env.DB, c.req.param('id'), body);
  return c.json(result);
});

clientsRoutes.post('/:id/extend', async (c) => {
  const body = await parseJsonBody(c.req.raw, extendClientSchema);
  const result = await extendClient(c.env.DB, c.req.param('id'), body);
  return c.json(result);
});
