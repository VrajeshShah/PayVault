import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { parseJsonBody } from '../lib/validation';
import {
  getBusinessProfile,
  getTheme,
  MAX_QR_DATA_URL_LEN,
  setBusinessProfile,
  setTheme
} from '../services/settings';

const themeBodySchema = z.strictObject({
  theme: z.string()
});

const businessBodySchema = z.strictObject({
  businessName: z.string().optional().default(''),
  payeeName: z.string().optional().default(''),
  upiId: z.string().optional().default(''),
  qrImageDataUrl: z.string().max(MAX_QR_DATA_URL_LEN).optional().default('')
});

export const settingsRoutes = new Hono<AppEnv>();

settingsRoutes.get('/theme', async (c) => {
  const theme = await getTheme(c.env.DB);
  return c.json({ theme });
});

settingsRoutes.put('/theme', async (c) => {
  const body = await parseJsonBody(c.req.raw, themeBodySchema);
  const theme = await setTheme(c.env.DB, body.theme);
  return c.json({ theme });
});

settingsRoutes.get('/business', async (c) => {
  const profile = await getBusinessProfile(c.env.DB);
  return c.json(profile);
});

settingsRoutes.put('/business', async (c) => {
  const body = await parseJsonBody(c.req.raw, businessBodySchema, 300_000);
  const profile = await setBusinessProfile(c.env.DB, body);
  return c.json(profile);
});
