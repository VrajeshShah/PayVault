import { Hono } from 'hono';
import type { AppInfo } from '../../shared/types';
import type { AppEnv } from '../env';
import { getSchemaVersion } from '../lib/db';
import { getTheme } from '../services/settings';

export const appInfoRoutes = new Hono<AppEnv>();

appInfoRoutes.get('/', async (c) => {
  const [schemaVersion, theme] = await Promise.all([
    getSchemaVersion(c.env.DB),
    getTheme(c.env.DB)
  ]);
  const info: AppInfo = {
    name: 'PayVault',
    version: c.env.APP_VERSION || '0.1.0',
    schemaVersion,
    databasePath: c.env.DATABASE_LABEL || 'cloudflare-d1:payvault-db',
    theme
  };
  return c.json(info);
});
