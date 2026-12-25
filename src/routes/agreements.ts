import { Hono } from 'hono';
import { z } from 'zod';
import type { BillingInterval } from '../../shared/types';
import type { AppEnv } from '../env';
import { DEFAULT_PAGE_LIMIT } from '../lib/db';
import { parseIntQueryParam, parseJsonBody } from '../lib/validation';
import { createAgreement, listAgreements } from '../services/agreements';

const agreementInputSchema = z.strictObject({
  clientId: z.string(),
  serviceId: z.string().nullable().optional(),
  title: z.string(),
  amountPaise: z.number().int().positive().max(999_999_999_999),
  billingInterval: z.enum([
    'one_time',
    'weekly',
    'monthly',
    'quarterly',
    'every_4_months',
    'yearly',
    'custom'
  ]),
  intervalDays: z.number().int().positive().max(3650).nullable().optional(),
  startDate: z.string(),
  endDate: z.string().optional().default(''),
  notes: z.string().optional().default(''),
  generateCount: z.number().int().min(0).max(24).optional().default(1)
});

export const agreementsRoutes = new Hono<AppEnv>();

agreementsRoutes.get('/', async (c) => {
  const page = await listAgreements(
    c.env.DB,
    c.req.query('clientId') ?? '',
    parseIntQueryParam(c.req.query('limit'), DEFAULT_PAGE_LIMIT),
    parseIntQueryParam(c.req.query('offset'), 0)
  );
  return c.json(page);
});

agreementsRoutes.post('/', async (c) => {
  const body = await parseJsonBody(c.req.raw, agreementInputSchema);
  const result = await createAgreement(c.env.DB, {
    ...body,
    billingInterval: body.billingInterval as BillingInterval
  });
  return c.json(result, 201);
});
