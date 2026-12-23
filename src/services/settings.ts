import { utcNowRFC3339 } from '../lib/db';
import { AppError } from '../middleware/errors';
import type { ThemeName } from '../../shared/types';

export const SETTING_KEY_THEME = 'appearance.theme';
export const THEME_DARK: ThemeName = 'dark';
export const THEME_LIGHT: ThemeName = 'light';

export function isValidTheme(value: string): value is ThemeName {
  return value === THEME_DARK || value === THEME_LIGHT;
}

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  if (!key.trim()) {
    throw new AppError(400, 'INVALID_INPUT', 'setting key must not be empty');
  }
  const row = await db
    .prepare('SELECT value FROM application_settings WHERE key = ?')
    .bind(key)
    .first<{ value: string }>();
  return row ? row.value : null;
}

export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  if (!key.trim()) {
    throw new AppError(400, 'INVALID_INPUT', 'setting key must not be empty');
  }
  const now = utcNowRFC3339();
  await db
    .prepare(
      `INSERT INTO application_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(key, value, now)
    .run();
}

export async function getTheme(db: D1Database): Promise<ThemeName> {
  const stored = await getSetting(db, SETTING_KEY_THEME);
  if (stored === null) {
    return THEME_DARK;
  }
  if (!isValidTheme(stored)) {
    throw new AppError(400, 'INVALID_THEME', `theme must be "dark" or "light": stored value "${stored}"`);
  }
  return stored;
}

export async function setTheme(db: D1Database, theme: string): Promise<ThemeName> {
  // Strict untrimmed, case-sensitive check matching Go settings.SetTheme parity.
  if (!isValidTheme(theme)) {
    throw new AppError(400, 'INVALID_THEME', 'theme must be "dark" or "light"');
  }
  await setSetting(db, SETTING_KEY_THEME, theme);
  return theme;
}
