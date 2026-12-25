import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { parseJsonBody } from '../lib/validation';
import { getTheme, setTheme } from '../services/settings';

const themeBodySchema = z.strictObject({
  theme: z.string()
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
