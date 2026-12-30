import { Hono } from 'hono';
import { z } from 'zod';
import type { PaymentMethod } from '../../shared/types';
import type { AppEnv } from '../env';
import { DEFAULT_PAGE_LIMIT } from '../lib/db';
import { parseIntQueryParam, parseJsonBody } from '../lib/validation';
import {
  createObligation,
  extendObligation,
  listObligations,
  listTransactions,
  recordPayment,
  voidTransaction
} from '../services/payments';

const obligationItemInputSchema = z.strictObject({
  catalogServiceId: z.string().nullable().optional(),
  serviceName: z.string(),
  amountPaise: z.number().int().positive().max(999_999_999_999)
});

const obligationInputSchema = z.strictObject({
  clientId: z.string(),
  serviceId: z.string().nullable().optional(),
  estimateId: z.string().nullable().optional(),
  title: z.string(),
  amountPaise: z.number().int().positive().max(999_999_999_999).optional(),
  dueDate: z.string(),
  periodTags: z.array(z.string().max(40)).max(24).optional().default([]),
  notes: z.string().optional().default(''),
  items: z.array(obligationItemInputSchema).min(1).max(25)
});

const recordPaymentSchema = z.strictObject({
  clientId: z.string(),
  amountPaise: z.number().int().positive().max(999_999_999_999),
  method: z.enum(['cash', 'bank_transfer', 'upi', 'card', 'other']),
  paidOn: z.string(),
  reference: z.string().optional().default(''),
  notes: z.string().optional().default(''),
  allocations: z
    .array(
      z.strictObject({
        obligationId: z.string(),
        amountPaise: z.number().int().positive().max(999_999_999_999)
      })
    )
    .min(1)
    .max(25)
});

const extendSchema = z.strictObject({
  newDueDate: z.string(),
  reason: z.string().optional().default('')
});

const voidSchema = z.strictObject({
  reason: z.string().optional().default('')
});

export const paymentsRoutes = new Hono<AppEnv>();

paymentsRoutes.get('/obligations', async (c) => {
  const page = await listObligations(
    c.env.DB,
    c.req.query('filter') ?? 'all',
    c.req.query('clientId') ?? '',
    parseIntQueryParam(c.req.query('limit'), DEFAULT_PAGE_LIMIT),
    parseIntQueryParam(c.req.query('offset'), 0)
  );
  return c.json(page);
});

paymentsRoutes.post('/obligations', async (c) => {
  const body = await parseJsonBody(c.req.raw, obligationInputSchema);
  const obligation = await createObligation(c.env.DB, body);
  return c.json(obligation, 201);
});

paymentsRoutes.post('/obligations/:id/extend', async (c) => {
  const body = await parseJsonBody(c.req.raw, extendSchema);
  const result = await extendObligation(c.env.DB, c.req.param('id'), body.newDueDate, body.reason);
  return c.json(result);
});

paymentsRoutes.get('/transactions', async (c) => {
  const page = await listTransactions(
    c.env.DB,
    c.req.query('clientId') ?? '',
    parseIntQueryParam(c.req.query('limit'), DEFAULT_PAGE_LIMIT),
    parseIntQueryParam(c.req.query('offset'), 0)
  );
  return c.json(page);
});

paymentsRoutes.post('/transactions', async (c) => {
  const body = await parseJsonBody(c.req.raw, recordPaymentSchema);
  const tx = await recordPayment(c.env.DB, {
    ...body,
    method: body.method as PaymentMethod
  });
  return c.json(tx, 201);
});

paymentsRoutes.post('/transactions/:id/void', async (c) => {
  const body = await parseJsonBody(c.req.raw, voidSchema);
  const tx = await voidTransaction(c.env.DB, c.req.param('id'), body.reason);
  return c.json(tx);
});
