import { Hono } from 'hono';
import { z } from 'zod';
import type { PeriodType } from '../../shared/types';
import type { AppEnv } from '../env';
import { DEFAULT_PAGE_LIMIT } from '../lib/db';
import { parseIntQueryParam, parseJsonBody } from '../lib/validation';
import {
  createEstimate,
  getEstimate,
  listEstimates,
  setEstimateStatus,
  updateEstimate
} from '../services/estimates';

const periodEnum = z.enum(['one_time', '1_month', '3_months', '6_months', '1_year', 'custom_days']);

const estimateItemSchema = z.strictObject({
  catalogServiceId: z.string().nullable().optional(),
  serviceName: z.string(),
  amountPaise: z.number().int().positive().max(39_999_999_999)
});

const estimateInputSchema = z.strictObject({
  clientName: z.string(),
  clientPhone: z.string().optional().default(''),
  title: z.string(),
  billingTerm: periodEnum,
  customDays: z.number().int().min(1).max(3650).nullable().optional(),
  dueDate: z.string().optional().default(''),
  notes: z.string().optional().default(''),
  items: z.array(estimateItemSchema).min(1).max(25)
});

const estimateStatusSchema = z.strictObject({
  status: z.enum(['draft', 'sent', 'approved', 'declined'])
});

export const estimatesRoutes = new Hono<AppEnv>();

estimatesRoutes.get('/', async (c) => {
  const page = await listEstimates(
    c.env.DB,
    c.req.query('clientId') ?? '',
    c.req.query('status') ?? 'all',
    parseIntQueryParam(c.req.query('limit'), DEFAULT_PAGE_LIMIT),
    parseIntQueryParam(c.req.query('offset'), 0),
    c.req.query('search') ?? ''
  );
  return c.json(page);
});

estimatesRoutes.get('/:id', async (c) => {
  const estimate = await getEstimate(c.env.DB, c.req.param('id'));
  return c.json(estimate);
});

estimatesRoutes.post('/', async (c) => {
  const body = await parseJsonBody(c.req.raw, estimateInputSchema);
  const estimate = await createEstimate(c.env.DB, {
    ...body,
    billingTerm: body.billingTerm as PeriodType
  });
  return c.json(estimate, 201);
});

estimatesRoutes.put('/:id', async (c) => {
  const body = await parseJsonBody(c.req.raw, estimateInputSchema);
  const estimate = await updateEstimate(c.env.DB, c.req.param('id'), {
    ...body,
    billingTerm: body.billingTerm as PeriodType
  });
  return c.json(estimate);
});

estimatesRoutes.patch('/:id/status', async (c) => {
  const body = await parseJsonBody(c.req.raw, estimateStatusSchema);
  const estimate = await setEstimateStatus(c.env.DB, c.req.param('id'), body.status);
  return c.json(estimate);
});
