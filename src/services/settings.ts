import type { BusinessProfile, ThemeName } from '../../shared/types';
import { utcNowRFC3339 } from '../lib/db';
import { MAX_NAME_LEN, validateMaxRunes } from '../lib/validation';
import { AppError } from '../middleware/errors';

export const SETTING_KEY_THEME = 'appearance.theme';
export const SETTING_KEY_BUSINESS_NAME = 'business.name';
export const SETTING_KEY_PAYEE_NAME = 'business.payee_name';
export const SETTING_KEY_UPI_ID = 'business.upi_id';
export const SETTING_KEY_QR_IMAGE = 'business.qr_image_data_url';

export const THEME_DARK: ThemeName = 'dark';
export const THEME_LIGHT: ThemeName = 'light';

export const MAX_QR_DATA_URL_LEN = 260_000;
const QR_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const UPI_ID_RE = /^[a-zA-Z0-9._-]{2,128}@[a-zA-Z0-9.-]{2,64}$/;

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
  if (!isValidTheme(theme)) {
    throw new AppError(400, 'INVALID_THEME', 'theme must be "dark" or "light"');
  }
  await setSetting(db, SETTING_KEY_THEME, theme);
  return theme;
}

export async function getBusinessProfile(db: D1Database): Promise<BusinessProfile> {
  const { results } = await db
    .prepare('SELECT key, value FROM application_settings WHERE key IN (?, ?, ?, ?)')
    .bind(SETTING_KEY_BUSINESS_NAME, SETTING_KEY_PAYEE_NAME, SETTING_KEY_UPI_ID, SETTING_KEY_QR_IMAGE)
    .all<{ key: string; value: string }>();
  const map = new Map(results.map((r) => [r.key, r.value]));
  return {
    businessName: map.get(SETTING_KEY_BUSINESS_NAME) ?? '',
    payeeName: map.get(SETTING_KEY_PAYEE_NAME) ?? '',
    upiId: map.get(SETTING_KEY_UPI_ID) ?? '',
    qrImageDataUrl: map.get(SETTING_KEY_QR_IMAGE) ?? ''
  };
}

export async function setBusinessProfile(db: D1Database, raw: BusinessProfile): Promise<BusinessProfile> {
  const businessName = validateMaxRunes('business name', raw.businessName.trim(), MAX_NAME_LEN);
  const payeeName = validateMaxRunes('payee name', raw.payeeName.trim(), MAX_NAME_LEN);
  const upiId = raw.upiId.trim();
  if (upiId !== '' && !UPI_ID_RE.test(upiId)) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: UPI ID format must look like name@bank');
  }
  const qrImageDataUrl = raw.qrImageDataUrl.trim();
  if (qrImageDataUrl !== '') {
    if (qrImageDataUrl.length > MAX_QR_DATA_URL_LEN) {
      throw new AppError(400, 'INVALID_INPUT', 'invalid input: QR image exceeds maximum allowed size (180 KB)');
    }
    if (!QR_DATA_URL_RE.test(qrImageDataUrl)) {
      throw new AppError(400, 'INVALID_INPUT', 'invalid input: QR image must be a base64 PNG, JPEG, or WebP data URL');
    }
  }

  const now = utcNowRFC3339();
  const upsertSql =
    'INSERT INTO application_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at';
  await db.batch([
    db.prepare(upsertSql).bind(SETTING_KEY_BUSINESS_NAME, businessName, now),
    db.prepare(upsertSql).bind(SETTING_KEY_PAYEE_NAME, payeeName, now),
    db.prepare(upsertSql).bind(SETTING_KEY_UPI_ID, upiId, now),
    db.prepare(upsertSql).bind(SETTING_KEY_QR_IMAGE, qrImageDataUrl, now)
  ]);

  return { businessName, payeeName, upiId, qrImageDataUrl };
}
