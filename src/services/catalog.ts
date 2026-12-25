import type {
  CatalogService,
  CatalogServiceInput,
  CatalogServiceStatus,
  PeriodType,
  ServiceBillingType
} from '../../shared/types';
import { generateHexId, utcNowRFC3339 } from '../lib/db';
import { validateNonNegativePaise } from '../lib/money';
import { assertNoControlChars, MAX_NAME_LEN, MAX_TEXT_LEN, requireTrimmedId, validateMaxRunes } from '../lib/validation';
import { AppError } from '../middleware/errors';

export const VALID_PERIOD_TYPES = new Set<string>([
  'one_time',
  '1_month',
  '3_months',
  '6_months',
  '1_year',
  'custom_days'
]);

const VALID_BILLING_TYPES = new Set<string>(['one_time', 'recurring']);
const VALID_CATALOG_STATUSES = new Set<string>(['all', 'active', 'archived']);

interface CatalogRow {
  id: string;
  name: string;
  description: string;
  default_amount_paise: number;
  billing_type: string;
  status: string;
  created_at: string;
  updated_at: string;
}

const CATALOG_SELECT = {
  all: 'SELECT id, name, description, default_amount_paise, billing_type, status, created_at, updated_at FROM service_catalog ORDER BY name COLLATE NOCASE, id LIMIT 200',
  active: "SELECT id, name, description, default_amount_paise, billing_type, status, created_at, updated_at FROM service_catalog WHERE status = 'active' ORDER BY name COLLATE NOCASE, id LIMIT 200",
  archived: "SELECT id, name, description, default_amount_paise, billing_type, status, created_at, updated_at FROM service_catalog WHERE status = 'archived' ORDER BY name COLLATE NOCASE, id LIMIT 200"
} as const;

function mapCatalogRow(row: CatalogRow): CatalogService {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    defaultAmountPaise: Number(row.default_amount_paise),
    billingType: row.billing_type as ServiceBillingType,
    status: row.status as CatalogServiceStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function resolvePeriodCustomDays(periodType: PeriodType, rawDays: number | null | undefined): number | null {
  if (!VALID_PERIOD_TYPES.has(periodType)) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: unsupported period type');
  }
  const value = rawDays ?? null;
  if (periodType !== 'custom_days') {
    if (value !== null) {
      throw new AppError(400, 'INVALID_INPUT', 'invalid input: customDays is only valid for custom_days period type');
    }
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 3650) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: customDays must be an integer between 1 and 3650');
  }
  return value;
}

function validateCatalogInput(input: CatalogServiceInput): {
  name: string;
  description: string;
  defaultAmountPaise: number;
  billingType: ServiceBillingType;
} {
  assertNoControlChars('service name', input.name);
  const name = validateMaxRunes('service name', input.name.trim(), MAX_NAME_LEN);
  if (!name) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: service name is required');
  }
  const description = validateMaxRunes('service description', (input.description ?? '').trim(), MAX_TEXT_LEN);
  const defaultAmountPaise = validateNonNegativePaise(input.defaultAmountPaise ?? 0, 'defaultAmountPaise');
  const billingType = (input.billingType ?? 'recurring') as ServiceBillingType;
  if (!VALID_BILLING_TYPES.has(billingType)) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: billingType must be "one_time" or "recurring"');
  }
  return { name, description, defaultAmountPaise, billingType };
}

function mapUniqueNameError(err: unknown): never {
  const msg = err instanceof Error ? err.message : '';
  if (msg.includes('UNIQUE constraint failed')) {
    throw new AppError(409, 'CONFLICT', 'a catalog service with this name already exists');
  }
  throw err;
}

export async function listCatalogServices(db: D1Database, rawStatus: string): Promise<CatalogService[]> {
  const status = rawStatus.trim();
  if (!VALID_CATALOG_STATUSES.has(status)) {
    throw new AppError(400, 'INVALID_STATUS', 'invalid status: catalog status filter must be "all", "active", or "archived"');
  }
  const sql = CATALOG_SELECT[status as keyof typeof CATALOG_SELECT];
  const { results } = await db.prepare(sql).all<CatalogRow>();
  return results.map(mapCatalogRow);
}

export async function createCatalogService(db: D1Database, rawInput: CatalogServiceInput): Promise<CatalogService> {
  const clean = validateCatalogInput(rawInput);
  const id = generateHexId();
  const now = utcNowRFC3339();
  try {
    await db
      .prepare(
        "INSERT INTO service_catalog (id, name, description, default_amount_paise, billing_type, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)"
      )
      .bind(id, clean.name, clean.description, clean.defaultAmountPaise, clean.billingType, now, now)
      .run();
  } catch (err) {
    mapUniqueNameError(err);
  }
  return { id, ...clean, status: 'active', createdAt: now, updatedAt: now };
}

export async function updateCatalogService(
  db: D1Database,
  rawId: string,
  rawInput: CatalogServiceInput
): Promise<CatalogService> {
  const id = requireTrimmedId(rawId, 'catalog service id');
  const clean = validateCatalogInput(rawInput);
  const now = utcNowRFC3339();
  let row: CatalogRow | null = null;
  try {
    row = await db
      .prepare(
        'UPDATE service_catalog SET name = ?, description = ?, default_amount_paise = ?, billing_type = ?, updated_at = ? WHERE id = ? RETURNING id, name, description, default_amount_paise, billing_type, status, created_at, updated_at'
      )
      .bind(clean.name, clean.description, clean.defaultAmountPaise, clean.billingType, now, id)
      .first<CatalogRow>();
  } catch (err) {
    mapUniqueNameError(err);
  }
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'catalog service not found');
  }
  return mapCatalogRow(row);
}

export async function setCatalogServiceStatus(
  db: D1Database,
  rawId: string,
  rawStatus: string
): Promise<CatalogService> {
  const id = requireTrimmedId(rawId, 'catalog service id');
  const status = rawStatus.trim();
  if (status !== 'active' && status !== 'archived') {
    throw new AppError(400, 'INVALID_STATUS', 'invalid status: catalog service status must be "active" or "archived"');
  }
  const now = utcNowRFC3339();
  const row = await db
    .prepare(
      'UPDATE service_catalog SET status = ?, updated_at = ? WHERE id = ? RETURNING id, name, description, default_amount_paise, billing_type, status, created_at, updated_at'
    )
    .bind(status, now, id)
    .first<CatalogRow>();
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'catalog service not found');
  }
  return mapCatalogRow(row);
}
