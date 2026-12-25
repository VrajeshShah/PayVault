import { Hono } from 'hono';
import { z } from 'zod';
import type { ServiceBillingType } from '../../shared/types';
import type { AppEnv } from '../env';
import { parseJsonBody } from '../lib/validation';
import {
  createCatalogService,
  listCatalogServices,
  setCatalogServiceStatus,
  updateCatalogService
} from '../services/catalog';

const catalogInputSchema = z.strictObject({
  name: z.string(),
  description: z.string().optional().default(''),
  defaultAmountPaise: z.number().int().min(0).max(999_999_999_999).optional().default(0),
  billingType: z.enum(['one_time', 'recurring']).optional().default('recurring')
});

const catalogStatusSchema = z.strictObject({
  status: z.enum(['active', 'archived'])
});

export const catalogRoutes = new Hono<AppEnv>();

catalogRoutes.get('/', async (c) => {
  const items = await listCatalogServices(c.env.DB, c.req.query('status') ?? 'all');
  return c.json({ items });
});

catalogRoutes.post('/', async (c) => {
  const body = await parseJsonBody(c.req.raw, catalogInputSchema);
  const service = await createCatalogService(c.env.DB, {
    ...body,
    billingType: body.billingType as ServiceBillingType
  });
  return c.json(service, 201);
});

catalogRoutes.put('/:id', async (c) => {
  const body = await parseJsonBody(c.req.raw, catalogInputSchema);
  const service = await updateCatalogService(c.env.DB, c.req.param('id'), {
    ...body,
    billingType: body.billingType as ServiceBillingType
  });
  return c.json(service);
});

catalogRoutes.patch('/:id/status', async (c) => {
  const body = await parseJsonBody(c.req.raw, catalogStatusSchema);
  const service = await setCatalogServiceStatus(c.env.DB, c.req.param('id'), body.status);
  return c.json(service);
});
