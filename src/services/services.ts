import type { ListServicesFilter, Service, ServiceInput, ServicePage } from '../../shared/types';
import { generateHexId, normalizePagination, utcNowRFC3339 } from '../lib/db';
import { assertNoControlChars, MAX_ID_LEN, MAX_NAME_LEN, MAX_TEXT_LEN, requireTrimmedId, validateMaxRunes } from '../lib/validation';
import { AppError } from '../middleware/errors';

interface ServiceRow {
  id: string;
  client_id: string;
  name: string;
  description: string;
  status: string;
  restriction_reason: string;
  restricted_at: string;
  created_at: string;
  updated_at: string;
}

function mapServiceRow(row: ServiceRow): Service {
  return {
    id: row.id,
    clientId: row.client_id,
    name: row.name,
    description: row.description,
    status: row.status,
    restrictionReason: row.restriction_reason,
    restrictedAt: row.restricted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function validateServiceFields(name: string, description: string): { name: string; description: string } {
  const cleanName = name.trim();
  if (!cleanName) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: service name is required');
  }
  validateMaxRunes('service name', cleanName, MAX_NAME_LEN);
  const cleanDesc = validateMaxRunes('service description', description.trim(), MAX_TEXT_LEN);
  return { name: cleanName, description: cleanDesc };
}

export async function listServices(db: D1Database, filter: ListServicesFilter): Promise<ServicePage> {
  const clientId = requireTrimmedId(filter.clientId, 'client id');
  const { limit, offset } = normalizePagination(filter.limit, filter.offset);

  const countRow = await db
    .prepare(
      `SELECT COUNT(c.id) AS client_rows, COUNT(s.id) AS total
       FROM clients c
       LEFT JOIN services s ON s.client_id = c.id
       WHERE c.id = ?`
    )
    .bind(clientId)
    .first<{ client_rows: number; total: number }>();

  if (Number(countRow?.client_rows ?? 0) === 0) {
    throw new AppError(404, 'NOT_FOUND', 'record not found');
  }
  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { items: [], total: 0, limit, offset };
  }

  const { results } = await db
    .prepare(
      `SELECT id, client_id, name, description, status, restriction_reason, restricted_at, created_at, updated_at
       FROM services
       WHERE client_id = ?
       ORDER BY name COLLATE NOCASE, id
       LIMIT ? OFFSET ?`
    )
    .bind(clientId, limit, offset)
    .all<ServiceRow>();

  return { items: results.map(mapServiceRow), total, limit, offset };
}

export async function createService(db: D1Database, rawInput: ServiceInput): Promise<Service> {
  const clientId = requireTrimmedId(rawInput.clientId, 'client id');
  const { name, description } = validateServiceFields(rawInput.name, rawInput.description);
  const id = generateHexId();
  const now = utcNowRFC3339();

  // Atomic conditional insert avoids TOCTOU race and stays within 1 D1 query.
  const res = await db
    .prepare(
      `INSERT INTO services (id, client_id, name, description, status, restriction_reason, restricted_at, created_at, updated_at)
       SELECT ?, ?, ?, ?, 'active', '', '', ?, ?
       WHERE EXISTS (SELECT 1 FROM clients WHERE id = ?)`
    )
    .bind(id, clientId, name, description, now, now, clientId)
    .run();

  if (Number(res.meta?.changes ?? 0) === 0) {
    throw new AppError(404, 'NOT_FOUND', 'record not found');
  }
  return {
    id,
    clientId,
    name,
    description,
    status: 'active',
    restrictionReason: '',
    restrictedAt: '',
    createdAt: now,
    updatedAt: now
  };
}

export async function updateService(db: D1Database, rawId: string, rawInput: { clientId?: string; name: string; description: string }): Promise<Service> {
  const id = requireTrimmedId(rawId, 'service id');
  if (rawInput.clientId !== undefined) {
    assertNoControlChars('client id', rawInput.clientId);
    if (rawInput.clientId.length > MAX_ID_LEN) {
      throw new AppError(400, 'INVALID_INPUT', 'invalid input: client id is malformed');
    }
    if (rawInput.clientId.trim() !== '') {
      requireTrimmedId(rawInput.clientId, 'client id');
    }
  }
  const { name, description } = validateServiceFields(rawInput.name, rawInput.description);
  const now = utcNowRFC3339();

  const row = await db
    .prepare(
      `UPDATE services
       SET name = ?, description = ?, updated_at = ?
       WHERE id = ?
       RETURNING id, client_id, name, description, status, restriction_reason, restricted_at, created_at, updated_at`
    )
    .bind(name, description, now, id)
    .first<ServiceRow>();
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'record not found');
  }
  return mapServiceRow(row);
}

export async function setServiceStatus(
  db: D1Database,
  rawId: string,
  rawStatus: string,
  rawReason: string
): Promise<Service> {
  const id = requireTrimmedId(rawId, 'service id');
  const status = rawStatus.trim();
  if (status !== 'active' && status !== 'restricted' && status !== 'inactive') {
    throw new AppError(400, 'INVALID_STATUS', 'invalid status: service status must be "active", "restricted", or "inactive"');
  }
  const now = utcNowRFC3339();
  const cleanReason = validateMaxRunes('restriction reason', rawReason.trim(), MAX_TEXT_LEN);
  const restrictionReason = status === 'restricted' ? cleanReason : '';
  const restrictedAt = status === 'restricted' ? now : '';

  const row = await db
    .prepare(
      `UPDATE services
       SET status = ?, restriction_reason = ?, restricted_at = ?, updated_at = ?
       WHERE id = ?
       RETURNING id, client_id, name, description, status, restriction_reason, restricted_at, created_at, updated_at`
    )
    .bind(status, restrictionReason, restrictedAt, now, id)
    .first<ServiceRow>();
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'record not found');
  }
  return mapServiceRow(row);
}
