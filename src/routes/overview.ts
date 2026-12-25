import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { getOverviewSummary } from '../services/payments';

export const overviewRoutes = new Hono<AppEnv>();

overviewRoutes.get('/', async (c) => {
  const summary = await getOverviewSummary(c.env.DB);
  return c.json(summary);
});
