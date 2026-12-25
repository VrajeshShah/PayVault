import type { Client, ClientInput, ClientPage, ListClientsFilter } from '../../shared/types';
import { generateHexId, normalizePagination, utcNowRFC3339 } from '../lib/db';
import {
  byteLength,
  isValidBareEmail,
  MAX_EMAIL_BYTES,
  MAX_NAME_LEN,
  MAX_PHONE_LEN,
  MAX_TEXT_LEN,
  requireTrimmedId,
  validateMaxRunes
} from '../lib/validation';
import { AppError } from '../middleware/errors';

interface ClientRow {
  id: string;
  name: string;
  contact_name: string;
  email: string;
  phone: string;
  notes: string;
  status: string;
  created_at: string;
  updated_at: string;
}

function mapClientRow(row: ClientRow): Client {
  return {
    id: row.id,
    name: row.name,
    contactName: row.contact_name,
    email: row.email,
    phone: row.phone,
    notes: row.notes,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function validateClientInput(input: ClientInput): ClientInput {
  const name = input.name.trim();
  if (!name) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: client name is required');
  }
  validateMaxRunes('client name', name, MAX_NAME_LEN);
  const contactName = validateMaxRunes('contact name', input.contactName.trim(), MAX_NAME_LEN);
  const phone = validateMaxRunes('phone', input.phone.trim(), MAX_PHONE_LEN);
  const notes = validateMaxRunes('notes', input.notes.trim(), MAX_TEXT_LEN);
  const email = input.email.trim();
  if (email !== '') {
    if (byteLength(email) > MAX_EMAIL_BYTES) {
      throw new AppError(400, 'INVALID_INPUT', `invalid input: email exceeds ${MAX_EMAIL_BYTES} characters`);
    }
    if (!isValidBareEmail(email)) {
      throw new AppError(400, 'INVALID_INPUT', 'invalid input: email format is invalid');
    }
  }
  return { name, contactName, email, phone, notes };
}

const CLIENT_LIST_QUERIES = {
  all: {
    count: 'SELECT COUNT(*) AS total FROM clients',
    select:
      'SELECT id, name, contact_name, email, phone, notes, status, created_at, updated_at FROM clients ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?'
  },
  status: {
    count: 'SELECT COUNT(*) AS total FROM clients WHERE status = ?',
    select:
      'SELECT id, name, contact_name, email, phone, notes, status, created_at, updated_at FROM clients WHERE status = ? ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?'
  },
  search: {
    count:
      'SELECT COUNT(*) AS total FROM clients WHERE (instr(lower(name), lower(?)) > 0 OR instr(lower(contact_name), lower(?)) > 0 OR instr(lower(email), lower(?)) > 0)',
    select:
      'SELECT id, name, contact_name, email, phone, notes, status, created_at, updated_at FROM clients WHERE (instr(lower(name), lower(?)) > 0 OR instr(lower(contact_name), lower(?)) > 0 OR instr(lower(email), lower(?)) > 0) ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?'
  },
  both: {
    count:
      'SELECT COUNT(*) AS total FROM clients WHERE status = ? AND (instr(lower(name), lower(?)) > 0 OR instr(lower(contact_name), lower(?)) > 0 OR instr(lower(email), lower(?)) > 0)',
    select:
      'SELECT id, name, contact_name, email, phone, notes, status, created_at, updated_at FROM clients WHERE status = ? AND (instr(lower(name), lower(?)) > 0 OR instr(lower(contact_name), lower(?)) > 0 OR instr(lower(email), lower(?)) > 0) ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?'
  }
} as const;

function buildClientsQuery(filter: ListClientsFilter): {
  countSql: string;
  selectSql: string;
  params: string[];
} {
  const status = filter.status.trim();
  let activeStatus = '';
  if (status !== '' && status !== 'all') {
    if (status !== 'active' && status !== 'archived') {
      throw new AppError(400, 'INVALID_STATUS', 'invalid status: client status filter must be "all", "active", or "archived"');
    }
    activeStatus = status;
  }

  const search = validateMaxRunes('search query', filter.search.trim(), MAX_NAME_LEN);
  const pattern = search;

  if (activeStatus !== '' && pattern !== '') {
    return {
      countSql: CLIENT_LIST_QUERIES.both.count,
      selectSql: CLIENT_LIST_QUERIES.both.select,
      params: [activeStatus, pattern, pattern, pattern]
    };
  }
  if (activeStatus !== '') {
    return {
      countSql: CLIENT_LIST_QUERIES.status.count,
      selectSql: CLIENT_LIST_QUERIES.status.select,
      params: [activeStatus]
    };
  }
  if (pattern !== '') {
    return {
      countSql: CLIENT_LIST_QUERIES.search.count,
      selectSql: CLIENT_LIST_QUERIES.search.select,
      params: [pattern, pattern, pattern]
    };
  }
  return {
    countSql: CLIENT_LIST_QUERIES.all.count,
    selectSql: CLIENT_LIST_QUERIES.all.select,
    params: []
  };
}

export async function listClients(db: D1Database, filter: ListClientsFilter): Promise<ClientPage> {
  const { limit, offset } = normalizePagination(filter.limit, filter.offset);
  const { countSql, selectSql, params } = buildClientsQuery(filter);

  const countRow = await db
    .prepare(countSql)
    .bind(...params)
    .first<{ total: number }>();
  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { items: [], total: 0, limit, offset };
  }

  const { results } = await db
    .prepare(selectSql)
    .bind(...params, limit, offset)
    .all<ClientRow>();

  return { items: results.map(mapClientRow), total, limit, offset };
}

export async function getClient(db: D1Database, rawId: string): Promise<Client> {
  const id = requireTrimmedId(rawId, 'client id');
  const row = await db
    .prepare(
      `SELECT id, name, contact_name, email, phone, notes, status, created_at, updated_at
       FROM clients WHERE id = ?`
    )
    .bind(id)
    .first<ClientRow>();
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'record not found');
  }
  return mapClientRow(row);
}

export async function createClient(db: D1Database, rawInput: ClientInput): Promise<Client> {
  const input = validateClientInput(rawInput);
  const id = generateHexId();
  const now = utcNowRFC3339();
  await db
    .prepare(
      `INSERT INTO clients (id, name, contact_name, email, phone, notes, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`
    )
    .bind(id, input.name, input.contactName, input.email, input.phone, input.notes, now, now)
    .run();
  return { id, ...input, status: 'active', createdAt: now, updatedAt: now };
}

export async function updateClient(db: D1Database, rawId: string, rawInput: ClientInput): Promise<Client> {
  const id = requireTrimmedId(rawId, 'client id');
  const input = validateClientInput(rawInput);
  const now = utcNowRFC3339();
  const row = await db
    .prepare(
      `UPDATE clients
       SET name = ?, contact_name = ?, email = ?, phone = ?, notes = ?, updated_at = ?
       WHERE id = ?
       RETURNING id, name, contact_name, email, phone, notes, status, created_at, updated_at`
    )
    .bind(input.name, input.contactName, input.email, input.phone, input.notes, now, id)
    .first<ClientRow>();
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'record not found');
  }
  return mapClientRow(row);
}

export async function setClientStatus(db: D1Database, rawId: string, rawStatus: string): Promise<Client> {
  const id = requireTrimmedId(rawId, 'client id');
  const status = rawStatus.trim();
  if (status !== 'active' && status !== 'archived') {
    throw new AppError(400, 'INVALID_STATUS', 'invalid status: client status must be "active" or "archived"');
  }
  const now = utcNowRFC3339();
  const row = await db
    .prepare(
      `UPDATE clients
       SET status = ?, updated_at = ?
       WHERE id = ?
       RETURNING id, name, contact_name, email, phone, notes, status, created_at, updated_at`
    )
    .bind(status, now, id)
    .first<ClientRow>();
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'record not found');
  }
  return mapClientRow(row);
}
