import type {
  Estimate,
  EstimateInput,
  EstimateItem,
  EstimateItemInput,
  EstimatePage,
  EstimateStatus,
  PeriodType
} from '../../shared/types';
import { parseISODate, todayISODate } from '../lib/dates';
import { generateHexId, normalizePagination, utcNowRFC3339 } from '../lib/db';
import { MAX_AMOUNT_PAISE, validatePositivePaise } from '../lib/money';
import { assertNoControlChars, MAX_NAME_LEN, MAX_TEXT_LEN, requireTrimmedId, validateMaxRunes } from '../lib/validation';
import { AppError } from '../middleware/errors';
import { resolvePeriodCustomDays } from './catalog';

const VALID_ESTIMATE_STATUSES = new Set<string>(['all', 'draft', 'sent', 'approved', 'declined']);
const EDITABLE_STATUSES = new Set<string>(['draft', 'sent', 'approved', 'declined']);

interface EstimateRow {
  id: string;
  estimate_number: string;
  client_id: string;
  client_name: string;
  client_phone: string;
  title: string;
  billing_term: string;
  custom_days: number | null;
  status: string;
  total_paise: number;
  due_date: string;
  notes: string;
  approved_at: string;
  created_at: string;
  updated_at: string;
}

interface EstimateItemRow {
  id: string;
  estimate_id: string;
  catalog_service_id: string | null;
  service_name: string;
  amount_paise: number;
  sort_order: number;
}

const ESTIMATE_BASE_SELECT =
  'SELECT e.id, e.estimate_number, e.client_id, c.name AS client_name, c.phone AS client_phone, e.title, e.billing_term, e.custom_days, e.status, e.total_paise, e.due_date, e.notes, e.approved_at, e.created_at, e.updated_at FROM estimates e JOIN clients c ON c.id = e.client_id ';

const ESTIMATE_LIST_QUERIES = {
  all: {
    count: 'SELECT COUNT(*) AS total FROM estimates e',
    select: `${ESTIMATE_BASE_SELECT}ORDER BY e.created_at DESC, e.id LIMIT ? OFFSET ?`
  },
  status: {
    count: 'SELECT COUNT(*) AS total FROM estimates e WHERE e.status = ?',
    select: `${ESTIMATE_BASE_SELECT}WHERE e.status = ? ORDER BY e.created_at DESC, e.id LIMIT ? OFFSET ?`
  },
  client: {
    count: 'SELECT COUNT(*) AS total FROM estimates e WHERE e.client_id = ?',
    select: `${ESTIMATE_BASE_SELECT}WHERE e.client_id = ? ORDER BY e.created_at DESC, e.id LIMIT ? OFFSET ?`
  },
  both: {
    count: 'SELECT COUNT(*) AS total FROM estimates e WHERE e.client_id = ? AND e.status = ?',
    select: `${ESTIMATE_BASE_SELECT}WHERE e.client_id = ? AND e.status = ? ORDER BY e.created_at DESC, e.id LIMIT ? OFFSET ?`
  }
} as const;

const ESTIMATE_BY_ID_SELECT = `${ESTIMATE_BASE_SELECT}WHERE e.id = ?`;

const ESTIMATE_ITEMS_BATCH_SELECT =
  'SELECT id, estimate_id, catalog_service_id, service_name, amount_paise, sort_order FROM estimate_items WHERE estimate_id IN (SELECT value FROM json_each(?)) ORDER BY sort_order ASC, id';

function mapItemRow(row: EstimateItemRow): EstimateItem {
  return {
    id: row.id,
    estimateId: row.estimate_id,
    catalogServiceId: row.catalog_service_id ?? null,
    serviceName: row.service_name,
    amountPaise: Number(row.amount_paise),
    sortOrder: Number(row.sort_order)
  };
}

function mapEstimateRow(row: EstimateRow, items: EstimateItem[]): Estimate {
  return {
    id: row.id,
    estimateNumber: row.estimate_number,
    clientId: row.client_id,
    clientName: row.client_name,
    clientPhone: row.client_phone,
    title: row.title,
    billingTerm: row.billing_term as PeriodType,
    customDays: row.custom_days === null ? null : Number(row.custom_days),
    status: row.status as EstimateStatus,
    totalPaise: Number(row.total_paise),
    dueDate: row.due_date,
    notes: row.notes,
    approvedAt: row.approved_at,
    items,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function validateEstimateItems(rawItems: EstimateItemInput[]): {
  items: Array<{ catalogServiceId: string | null; serviceName: string; amountPaise: number; sortOrder: number }>;
  totalPaise: number;
} {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: at least one service line item is required');
  }
  if (rawItems.length > 25) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: maximum 25 line items allowed per estimate');
  }
  let totalPaise = 0;
  const items = rawItems.map((raw, idx) => {
    const rawCatalogId = raw.catalogServiceId?.trim() ?? '';
    const catalogServiceId = rawCatalogId === '' ? null : requireTrimmedId(rawCatalogId, 'catalog service id');
    assertNoControlChars('service name', raw.serviceName);
    const serviceName = validateMaxRunes('service name', raw.serviceName.trim(), MAX_NAME_LEN);
    if (!serviceName) {
      throw new AppError(400, 'INVALID_INPUT', 'invalid input: service name is required on every line item');
    }
    const amountPaise = validatePositivePaise(raw.amountPaise, 'item amountPaise');
    totalPaise += amountPaise;
    if (totalPaise > MAX_AMOUNT_PAISE) {
      throw new AppError(400, 'INVALID_INPUT', 'invalid input: estimate total exceeds maximum allowed amount');
    }
    return { catalogServiceId, serviceName, amountPaise, sortOrder: idx };
  });
  return { items, totalPaise };
}

function validateEstimateInput(input: EstimateInput): {
  clientId: string;
  title: string;
  billingTerm: PeriodType;
  customDays: number | null;
  dueDate: string;
  notes: string;
  items: ReturnType<typeof validateEstimateItems>['items'];
  totalPaise: number;
} {
  const clientId = requireTrimmedId(input.clientId, 'client id');
  assertNoControlChars('title', input.title);
  const title = validateMaxRunes('title', input.title.trim(), MAX_NAME_LEN);
  if (!title) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: estimate title is required');
  }
  const billingTerm = input.billingTerm;
  const customDays = resolvePeriodCustomDays(billingTerm, input.customDays);
  const dueDate = (input.dueDate ?? '').trim();
  if (dueDate !== '') {
    parseISODate(dueDate, 'dueDate');
  }
  const notes = validateMaxRunes('notes', (input.notes ?? '').trim(), MAX_TEXT_LEN);
  const { items, totalPaise } = validateEstimateItems(input.items);
  return { clientId, title, billingTerm, customDays, dueDate, notes, items, totalPaise };
}

async function generateEstimateNumber(db: D1Database): Promise<string> {
  const year = todayISODate().slice(0, 4);
  const row = await db.prepare('SELECT COUNT(*) AS cnt FROM estimates').first<{ cnt: number }>();
  const seq = Number(row?.cnt ?? 0) + 1;
  const suffix = generateHexId().slice(0, 4).toUpperCase();
  return `EST-${year}-${String(seq).padStart(4, '0')}-${suffix}`;
}

async function loadItemsByEstimateIds(db: D1Database, estimateIds: string[]): Promise<Map<string, EstimateItem[]>> {
  const map = new Map<string, EstimateItem[]>();
  if (estimateIds.length === 0) {
    return map;
  }
  const { results } = await db
    .prepare(ESTIMATE_ITEMS_BATCH_SELECT)
    .bind(JSON.stringify(estimateIds))
    .all<EstimateItemRow>();
  for (const row of results) {
    const mapped = mapItemRow(row);
    const list = map.get(mapped.estimateId);
    if (list) {
      list.push(mapped);
    } else {
      map.set(mapped.estimateId, [mapped]);
    }
  }
  return map;
}

async function assertCatalogRefsExist(db: D1Database, catalogIds: string[]): Promise<void> {
  const uniqueIds = [...new Set(catalogIds)];
  if (uniqueIds.length === 0) {
    return;
  }
  const { results } = await db
    .prepare('SELECT id FROM service_catalog WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(uniqueIds))
    .all<{ id: string }>();
  if (results.length !== uniqueIds.length) {
    throw new AppError(404, 'NOT_FOUND', 'referenced catalog service not found');
  }
}

export async function listEstimates(
  db: D1Database,
  clientIdRaw: string,
  statusRaw: string,
  limitRaw: number,
  offsetRaw: number
): Promise<EstimatePage> {
  const { limit, offset } = normalizePagination(limitRaw, offsetRaw);
  const status = statusRaw.trim();
  if (!VALID_ESTIMATE_STATUSES.has(status)) {
    throw new AppError(400, 'INVALID_STATUS', 'invalid status: unsupported estimate status filter');
  }
  const clientId = clientIdRaw.trim() === '' ? '' : requireTrimmedId(clientIdRaw, 'client id');
  const activeStatus = status === 'all' ? '' : status;

  const spec =
    clientId && activeStatus
      ? ESTIMATE_LIST_QUERIES.both
      : clientId
        ? ESTIMATE_LIST_QUERIES.client
        : activeStatus
          ? ESTIMATE_LIST_QUERIES.status
          : ESTIMATE_LIST_QUERIES.all;
  const params =
    clientId && activeStatus ? [clientId, activeStatus] : clientId ? [clientId] : activeStatus ? [activeStatus] : [];

  const countRow = await db.prepare(spec.count).bind(...params).first<{ total: number }>();
  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { items: [], total: 0, limit, offset };
  }
  const { results } = await db.prepare(spec.select).bind(...params, limit, offset).all<EstimateRow>();
  const itemsMap = await loadItemsByEstimateIds(db, results.map((r) => r.id));
  return {
    items: results.map((r) => mapEstimateRow(r, itemsMap.get(r.id) ?? [])),
    total,
    limit,
    offset
  };
}

export async function getEstimate(db: D1Database, rawId: string): Promise<Estimate> {
  const id = requireTrimmedId(rawId, 'estimate id');
  const row = await db.prepare(ESTIMATE_BY_ID_SELECT).bind(id).first<EstimateRow>();
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'estimate not found');
  }
  const itemsMap = await loadItemsByEstimateIds(db, [id]);
  return mapEstimateRow(row, itemsMap.get(id) ?? []);
}

export async function createEstimate(db: D1Database, rawInput: EstimateInput): Promise<Estimate> {
  const clean = validateEstimateInput(rawInput);
  const catalogIds = clean.items.map((i) => i.catalogServiceId).filter((v): v is string => v !== null);
  const [client, estimateNumber] = await Promise.all([
    db.prepare('SELECT id, name, phone FROM clients WHERE id = ?').bind(clean.clientId).first<{ id: string; name: string; phone: string }>(),
    generateEstimateNumber(db),
    assertCatalogRefsExist(db, catalogIds)
  ]);
  if (!client) {
    throw new AppError(404, 'NOT_FOUND', 'client not found');
  }

  const estimateId = generateHexId();
  const now = utcNowRFC3339();
  const builtItems: EstimateItem[] = clean.items.map((item) => ({
    id: generateHexId(),
    estimateId,
    catalogServiceId: item.catalogServiceId,
    serviceName: item.serviceName,
    amountPaise: item.amountPaise,
    sortOrder: item.sortOrder
  }));

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        "INSERT INTO estimates (id, estimate_number, client_id, title, billing_term, custom_days, status, total_paise, due_date, notes, approved_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, '', ?, ?)"
      )
      .bind(estimateId, estimateNumber, clean.clientId, clean.title, clean.billingTerm, clean.customDays, clean.totalPaise, clean.dueDate, clean.notes, now, now)
  ];

  for (const item of builtItems) {
    statements.push(
      db
        .prepare(
          'INSERT INTO estimate_items (id, estimate_id, catalog_service_id, service_name, amount_paise, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .bind(item.id, estimateId, item.catalogServiceId, item.serviceName, item.amountPaise, item.sortOrder)
    );
  }

  await db.batch(statements);
  return {
    id: estimateId,
    estimateNumber,
    clientId: clean.clientId,
    clientName: client.name,
    clientPhone: client.phone,
    title: clean.title,
    billingTerm: clean.billingTerm,
    customDays: clean.customDays,
    status: 'draft',
    totalPaise: clean.totalPaise,
    dueDate: clean.dueDate,
    notes: clean.notes,
    approvedAt: '',
    items: builtItems,
    createdAt: now,
    updatedAt: now
  };
}

export async function updateEstimate(db: D1Database, rawId: string, rawInput: EstimateInput): Promise<Estimate> {
  const id = requireTrimmedId(rawId, 'estimate id');
  const clean = validateEstimateInput(rawInput);
  const catalogIds = clean.items.map((i) => i.catalogServiceId).filter((v): v is string => v !== null);
  const [existing, client] = await Promise.all([
    db.prepare(ESTIMATE_BY_ID_SELECT).bind(id).first<EstimateRow>(),
    db.prepare('SELECT id, name, phone FROM clients WHERE id = ?').bind(clean.clientId).first<{ id: string; name: string; phone: string }>(),
    assertCatalogRefsExist(db, catalogIds)
  ]);
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'estimate not found');
  }
  if (!client) {
    throw new AppError(404, 'NOT_FOUND', 'client not found');
  }

  if (existing.client_id !== clean.clientId) {
    const linked = await db
      .prepare('SELECT 1 AS hit FROM payment_obligations WHERE estimate_id = ? LIMIT 1')
      .bind(id)
      .first<{ hit: number }>();
    if (linked) {
      throw new AppError(409, 'CONFLICT', 'cannot change client on an estimate linked to existing payments');
    }
  }

  const now = utcNowRFC3339();
  const builtItems: EstimateItem[] = clean.items.map((item) => ({
    id: generateHexId(),
    estimateId: id,
    catalogServiceId: item.catalogServiceId,
    serviceName: item.serviceName,
    amountPaise: item.amountPaise,
    sortOrder: item.sortOrder
  }));

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        'UPDATE estimates SET client_id = ?, title = ?, billing_term = ?, custom_days = ?, total_paise = ?, due_date = ?, notes = ?, updated_at = ? WHERE id = ?'
      )
      .bind(clean.clientId, clean.title, clean.billingTerm, clean.customDays, clean.totalPaise, clean.dueDate, clean.notes, now, id),
    db.prepare('DELETE FROM estimate_items WHERE estimate_id = ?').bind(id)
  ];
  for (const item of builtItems) {
    statements.push(
      db
        .prepare(
          'INSERT INTO estimate_items (id, estimate_id, catalog_service_id, service_name, amount_paise, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .bind(item.id, id, item.catalogServiceId, item.serviceName, item.amountPaise, item.sortOrder)
    );
  }

  let batchResults: D1Result[];
  try {
    batchResults = await db.batch(statements);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('cannot reassign client on linked estimate')) {
      throw new AppError(409, 'CONFLICT', 'cannot change client on an estimate linked to existing payments');
    }
    throw err;
  }
  if (Number(batchResults[0]?.meta?.changes ?? 0) === 0) {
    throw new AppError(404, 'NOT_FOUND', 'estimate not found');
  }
  return mapEstimateRow(
    {
      ...existing,
      client_id: clean.clientId,
      client_name: client.name,
      client_phone: client.phone,
      title: clean.title,
      billing_term: clean.billingTerm,
      custom_days: clean.customDays,
      total_paise: clean.totalPaise,
      due_date: clean.dueDate,
      notes: clean.notes,
      updated_at: now
    },
    builtItems
  );
}

export async function setEstimateStatus(
  db: D1Database,
  rawId: string,
  rawStatus: string
): Promise<Estimate> {
  const id = requireTrimmedId(rawId, 'estimate id');
  const nextStatus = rawStatus.trim();
  if (!EDITABLE_STATUSES.has(nextStatus)) {
    throw new AppError(400, 'INVALID_STATUS', 'invalid status: estimate status must be draft, sent, approved, or declined');
  }
  const existing = await db.prepare(ESTIMATE_BY_ID_SELECT).bind(id).first<EstimateRow>();
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'estimate not found');
  }
  const now = utcNowRFC3339();
  const approvedAt = nextStatus === 'approved' ? (existing.approved_at || now) : existing.approved_at;
  await db
    .prepare('UPDATE estimates SET status = ?, approved_at = ?, updated_at = ? WHERE id = ?')
    .bind(nextStatus, approvedAt, now, id)
    .run();
  const itemsMap = await loadItemsByEstimateIds(db, [id]);
  return mapEstimateRow(
    { ...existing, status: nextStatus, approved_at: approvedAt, updated_at: now },
    itemsMap.get(id) ?? []
  );
}
