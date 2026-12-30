import type {
  ClientBalanceSummary,
  Extension,
  Obligation,
  ObligationBreakdownItem,
  ObligationFilter,
  ObligationInput,
  ObligationItemInput,
  ObligationPage,
  ObligationStatus,
  OverviewSummary,
  PaymentMethod,
  RecordPaymentInput,
  Transaction,
  TransactionPage,
  TransactionStatus
} from '../../shared/types';
import { addDaysISO, DEFAULT_DUE_SOON_DAYS, diffDaysISO, parseISODate, todayISODate } from '../lib/dates';
import { generateHexId, normalizePagination, utcNowRFC3339 } from '../lib/db';
import { assertClientAndService, MAX_AMOUNT_PAISE, validatePositivePaise } from '../lib/money';
import { assertNoControlChars, MAX_NAME_LEN, MAX_TEXT_LEN, requireTrimmedId, validateMaxRunes } from '../lib/validation';
import { AppError } from '../middleware/errors';

const VALID_METHODS = new Set<string>(['cash', 'bank_transfer', 'upi', 'card', 'other']);
const VALID_FILTERS = new Set<string>(['all', 'open', 'overdue', 'due_soon', 'upcoming', 'partial', 'paid', 'void']);

interface ObligationRow {
  id: string;
  client_id: string;
  client_name: string;
  client_phone: string;
  service_id: string | null;
  service_name: string | null;
  agreement_id: string | null;
  estimate_id: string | null;
  estimate_number: string | null;
  title: string;
  amount_paise: number;
  paid_paise: number;
  original_due_date: string;
  due_date: string;
  status: string;
  notes: string;
  period_tags: string;
  extension_count: number;
  created_at: string;
  updated_at: string;
}

interface DirectBreakdownRow {
  obligation_id: string;
  service_name: string;
  amount_paise: number;
}

interface LegacyBreakdownRow {
  estimate_id: string;
  service_name: string;
  amount_paise: number;
}

interface TransactionRow {
  id: string;
  client_id: string;
  client_name: string;
  amount_paise: number;
  method: string;
  paid_on: string;
  reference: string;
  notes: string;
  status: string;
  void_reason: string;
  voided_at: string;
  created_at: string;
}

const OBLIGATION_BASE_SELECT =
  "SELECT o.id, o.client_id, c.name AS client_name, c.phone AS client_phone, o.service_id, s.name AS service_name, o.agreement_id, o.estimate_id, e.estimate_number AS estimate_number, o.title, o.amount_paise, COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = o.id AND t.status = 'recorded'), 0) AS paid_paise, o.original_due_date, o.due_date, o.status, o.notes, o.period_tags, (SELECT COUNT(*) FROM extensions ex WHERE ex.obligation_id = o.id) AS extension_count, o.created_at, o.updated_at FROM payment_obligations o JOIN clients c ON c.id = o.client_id LEFT JOIN services s ON s.id = o.service_id LEFT JOIN estimates e ON e.id = o.estimate_id AND e.client_id = o.client_id ";

const OBLIGATIONS_QUERY: Record<ObligationFilter, { count: string; select: string }> = {
  all: {
    count: 'SELECT COUNT(*) AS total FROM payment_obligations o',
    select: `${OBLIGATION_BASE_SELECT}ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  open: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.status IN ('pending', 'partial')",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.status IN ('pending', 'partial') ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  overdue: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.status IN ('pending', 'partial') AND o.due_date < ?",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.status IN ('pending', 'partial') AND o.due_date < ? ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  due_soon: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.status IN ('pending', 'partial') AND o.due_date >= ? AND o.due_date <= ?",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.status IN ('pending', 'partial') AND o.due_date >= ? AND o.due_date <= ? ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  upcoming: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.status IN ('pending', 'partial') AND o.due_date > ?",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.status IN ('pending', 'partial') AND o.due_date > ? ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  partial: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.status = 'partial'",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.status = 'partial' ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  paid: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.status = 'paid'",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.status = 'paid' ORDER BY o.due_date DESC, o.id LIMIT ? OFFSET ?`
  },
  void: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.status = 'void'",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.status = 'void' ORDER BY o.due_date DESC, o.id LIMIT ? OFFSET ?`
  }
};

const OBLIGATIONS_BY_CLIENT_QUERY: Record<ObligationFilter, { count: string; select: string }> = {
  all: {
    count: 'SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.client_id = ?',
    select: `${OBLIGATION_BASE_SELECT}WHERE o.client_id = ? ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  open: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.client_id = ? AND o.status IN ('pending', 'partial')",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.client_id = ? AND o.status IN ('pending', 'partial') ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  overdue: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.client_id = ? AND o.status IN ('pending', 'partial') AND o.due_date < ?",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.client_id = ? AND o.status IN ('pending', 'partial') AND o.due_date < ? ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  due_soon: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.client_id = ? AND o.status IN ('pending', 'partial') AND o.due_date >= ? AND o.due_date <= ?",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.client_id = ? AND o.status IN ('pending', 'partial') AND o.due_date >= ? AND o.due_date <= ? ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  upcoming: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.client_id = ? AND o.status IN ('pending', 'partial') AND o.due_date > ?",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.client_id = ? AND o.status IN ('pending', 'partial') AND o.due_date > ? ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  partial: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.client_id = ? AND o.status = 'partial'",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.client_id = ? AND o.status = 'partial' ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
  },
  paid: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.client_id = ? AND o.status = 'paid'",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.client_id = ? AND o.status = 'paid' ORDER BY o.due_date DESC, o.id LIMIT ? OFFSET ?`
  },
  void: {
    count: "SELECT COUNT(*) AS total FROM payment_obligations o WHERE o.client_id = ? AND o.status = 'void'",
    select: `${OBLIGATION_BASE_SELECT}WHERE o.client_id = ? AND o.status = 'void' ORDER BY o.due_date DESC, o.id LIMIT ? OFFSET ?`
  }
};

const OBLIGATION_BY_ID_SELECT = `${OBLIGATION_BASE_SELECT}WHERE o.id = ?`;

const DIRECT_BREAKDOWN_BATCH_SELECT =
  'SELECT obligation_id, service_name, amount_paise FROM payment_obligation_items WHERE obligation_id IN (SELECT value FROM json_each(?)) ORDER BY sort_order ASC, id';

const LEGACY_BREAKDOWN_BATCH_SELECT =
  'SELECT estimate_id, service_name, amount_paise FROM estimate_items WHERE estimate_id IN (SELECT value FROM json_each(?)) ORDER BY sort_order ASC, id';

const OBLIGATIONS_FOR_PAYMENT_SELECT =
  "SELECT o.id, o.client_id, o.amount_paise, o.status, COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = o.id AND t.status = 'recorded'), 0) AS paid_paise FROM payment_obligations o WHERE o.id IN (SELECT value FROM json_each(?))";

export const RECALC_OPEN_OBLIGATION_STATUS_SQL =
  "UPDATE payment_obligations SET status = CASE WHEN status = 'void' THEN 'void' WHEN COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = payment_obligations.id AND t.status = 'recorded'), 0) >= amount_paise THEN 'paid' WHEN COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = payment_obligations.id AND t.status = 'recorded'), 0) > 0 THEN 'partial' ELSE 'pending' END, updated_at = ? WHERE id = ? AND status IN ('pending', 'partial')";

const RECALC_NON_VOID_OBLIGATION_STATUS_SQL =
  "UPDATE payment_obligations SET status = CASE WHEN status = 'void' THEN 'void' WHEN COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = payment_obligations.id AND t.status = 'recorded'), 0) >= amount_paise THEN 'paid' WHEN COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = payment_obligations.id AND t.status = 'recorded'), 0) > 0 THEN 'partial' ELSE 'pending' END, updated_at = ? WHERE id = ? AND status != 'void'";

export function mapConflictError(err: unknown): never {
  const msg = err instanceof Error ? err.message : '';
  if (msg.includes('CONFLICT_OBLIGATION_NOT_OPEN')) {
    throw new AppError(409, 'CONFLICT', 'cannot allocate payment to a non-open obligation');
  }
  if (msg.includes('CONFLICT_CLIENT_MISMATCH')) {
    throw new AppError(409, 'CONFLICT', 'obligation belongs to a different client');
  }
  if (msg.includes('CONFLICT_OVER_ALLOCATION')) {
    throw new AppError(409, 'CONFLICT', 'allocation exceeds obligation outstanding amount');
  }
  if (msg.includes('CONFLICT_ALREADY_VOIDED')) {
    throw new AppError(409, 'CONFLICT', 'transaction is already voided');
  }
  if (msg.includes('CONFLICT_EXTENSION_NOT_ALLOWED')) {
    throw new AppError(409, 'CONFLICT', 'obligation cannot be extended due to a concurrent state change');
  }
  if (msg.includes('UNIQUE constraint failed')) {
    throw new AppError(409, 'CONFLICT', 'duplicate obligation allocation');
  }
  throw err;
}

function parsePeriodTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
    }
  } catch {
    // Fallback to empty tags array if stored JSON is malformed.
  }
  return [];
}

function validatePeriodTags(raw: string[] | undefined): string[] {
  if (!raw || raw.length === 0) {
    return [];
  }
  if (raw.length > 24) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: maximum 24 month tags allowed per payment');
  }
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const tag of raw) {
    assertNoControlChars('month tag', tag);
    const clean = validateMaxRunes('month tag', tag.trim(), 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      cleaned.push(clean);
    }
  }
  return cleaned;
}

function mapObligationRow(
  row: ObligationRow,
  asOfDate: string,
  breakdown: ObligationBreakdownItem[] = []
): Obligation {
  const amountPaise = Number(row.amount_paise);
  const paidPaise = Number(row.paid_paise);
  const outstandingPaise = row.status === 'void' ? 0 : Math.max(amountPaise - paidPaise, 0);
  const isOpen = row.status === 'pending' || row.status === 'partial';
  const overdueDays = isOpen && row.due_date < asOfDate ? diffDaysISO(asOfDate, row.due_date) : 0;

  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    clientPhone: row.client_phone ?? '',
    serviceId: row.service_id ?? null,
    serviceName: row.service_name ?? '',
    agreementId: row.agreement_id ?? null,
    estimateId: row.estimate_id ?? null,
    estimateNumber: row.estimate_number ?? '',
    title: row.title,
    amountPaise,
    paidPaise,
    outstandingPaise,
    originalDueDate: row.original_due_date,
    dueDate: row.due_date,
    overdueDays,
    status: row.status as ObligationStatus,
    notes: row.notes,
    extensionCount: Number(row.extension_count),
    periodTags: parsePeriodTags(row.period_tags),
    breakdown,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapTransactionRow(row: TransactionRow): Transaction {
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    amountPaise: Number(row.amount_paise),
    method: row.method as PaymentMethod,
    paidOn: row.paid_on,
    reference: row.reference,
    notes: row.notes,
    status: row.status as TransactionStatus,
    voidReason: row.void_reason,
    voidedAt: row.voided_at,
    createdAt: row.created_at
  };
}

function resolveFilterParams(filter: ObligationFilter, asOfDate: string): string[] {
  const dueSoonEnd = addDaysISO(asOfDate, DEFAULT_DUE_SOON_DAYS);
  if (filter === 'overdue') {
    return [asOfDate];
  }
  if (filter === 'due_soon') {
    return [asOfDate, dueSoonEnd];
  }
  if (filter === 'upcoming') {
    return [dueSoonEnd];
  }
  return [];
}

function pushBreakdownEntry(
  map: Map<string, ObligationBreakdownItem[]>,
  key: string,
  entry: ObligationBreakdownItem
): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(entry);
  } else {
    map.set(key, [entry]);
  }
}

async function loadBreakdownsForRows(
  db: D1Database,
  rows: ObligationRow[]
): Promise<Map<string, ObligationBreakdownItem[]>> {
  const byObligation = new Map<string, ObligationBreakdownItem[]>();
  if (rows.length === 0) {
    return byObligation;
  }

  const obligationIds = rows.map((r) => r.id);
  const { results: directRows } = await db
    .prepare(DIRECT_BREAKDOWN_BATCH_SELECT)
    .bind(JSON.stringify(obligationIds))
    .all<DirectBreakdownRow>();
  for (const item of directRows) {
    pushBreakdownEntry(byObligation, item.obligation_id, {
      serviceName: item.service_name,
      amountPaise: Number(item.amount_paise)
    });
  }

  const fallbackRows = rows.filter(
    (r) => !byObligation.has(r.id) && Boolean(r.estimate_id) && Boolean(r.estimate_number)
  );
  const estimateIds = [...new Set(fallbackRows.map((r) => r.estimate_id as string))];
  if (estimateIds.length === 0) {
    return byObligation;
  }

  const byEstimate = new Map<string, ObligationBreakdownItem[]>();
  const { results: legacyRows } = await db
    .prepare(LEGACY_BREAKDOWN_BATCH_SELECT)
    .bind(JSON.stringify(estimateIds))
    .all<LegacyBreakdownRow>();
  for (const item of legacyRows) {
    pushBreakdownEntry(byEstimate, item.estimate_id, {
      serviceName: item.service_name,
      amountPaise: Number(item.amount_paise)
    });
  }
  for (const row of fallbackRows) {
    const legacy = byEstimate.get(row.estimate_id as string);
    if (legacy && legacy.length > 0) {
      byObligation.set(row.id, legacy);
    }
  }
  return byObligation;
}

export async function getObligationById(db: D1Database, id: string, asOfDate = todayISODate()): Promise<Obligation> {
  const row = await db.prepare(OBLIGATION_BY_ID_SELECT).bind(id).first<ObligationRow>();
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'obligation not found');
  }
  const breakdowns = await loadBreakdownsForRows(db, [row]);
  return mapObligationRow(row, asOfDate, breakdowns.get(row.id) ?? []);
}

interface CleanObligationItem {
  catalogServiceId: string | null;
  serviceName: string;
  amountPaise: number;
  sortOrder: number;
}

function validateObligationItems(rawItems: ObligationItemInput[]): {
  items: CleanObligationItem[];
  totalPaise: number;
} {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: at least one service item is required');
  }
  if (rawItems.length > 25) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: maximum 25 service items allowed per payment');
  }
  let totalPaise = 0;
  const items = rawItems.map((raw, idx) => {
    const rawCatalogId = raw.catalogServiceId?.trim() ?? '';
    const catalogServiceId = rawCatalogId === '' ? null : requireTrimmedId(rawCatalogId, 'catalog service id');
    assertNoControlChars('service name', raw.serviceName);
    const serviceName = validateMaxRunes('service name', raw.serviceName.trim(), MAX_NAME_LEN);
    if (!serviceName) {
      throw new AppError(400, 'INVALID_INPUT', 'invalid input: service name is required on every item');
    }
    const amountPaise = validatePositivePaise(raw.amountPaise, 'item amountPaise');
    totalPaise += amountPaise;
    if (totalPaise > MAX_AMOUNT_PAISE) {
      throw new AppError(400, 'INVALID_INPUT', 'invalid input: payment total exceeds maximum allowed amount');
    }
    return { catalogServiceId, serviceName, amountPaise, sortOrder: idx };
  });
  return { items, totalPaise };
}

function resolveObligationAmount(provided: number | undefined, itemsTotal: number): number {
  if (provided === undefined) {
    return itemsTotal;
  }
  const cleanProvided = validatePositivePaise(provided, 'amountPaise');
  if (cleanProvided !== itemsTotal) {
    throw new AppError(400, 'VALIDATION_ERROR', 'amountPaise must equal the sum of service items');
  }
  return itemsTotal;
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

async function assertEstimateMatchesClient(db: D1Database, estimateId: string, clientId: string): Promise<void> {
  const est = await db
    .prepare('SELECT id, client_id FROM estimates WHERE id = ?')
    .bind(estimateId)
    .first<{ id: string; client_id: string }>();
  if (!est) {
    throw new AppError(404, 'NOT_FOUND', 'estimate not found');
  }
  if (est.client_id !== clientId) {
    throw new AppError(409, 'CONFLICT', 'estimate belongs to a different client');
  }
}

function buildObligationInsertStatements(
  db: D1Database,
  params: {
    id: string;
    clientId: string;
    serviceId: string | null;
    estimateId: string | null;
    title: string;
    amountPaise: number;
    dueDate: string;
    notes: string;
    tagsJson: string;
    now: string;
    items: CleanObligationItem[];
  }
): D1PreparedStatement[] {
  const head = params.estimateId
    ? db
        .prepare(
          "INSERT INTO payment_obligations (id, client_id, service_id, agreement_id, estimate_id, title, amount_paise, original_due_date, due_date, status, notes, period_tags, created_at, updated_at) SELECT ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM estimates WHERE id = ? AND client_id = ?)"
        )
        .bind(
          params.id,
          params.clientId,
          params.serviceId,
          params.estimateId,
          params.title,
          params.amountPaise,
          params.dueDate,
          params.dueDate,
          params.notes,
          params.tagsJson,
          params.now,
          params.now,
          params.estimateId,
          params.clientId
        )
    : db
        .prepare(
          "INSERT INTO payment_obligations (id, client_id, service_id, agreement_id, estimate_id, title, amount_paise, original_due_date, due_date, status, notes, period_tags, created_at, updated_at) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)"
        )
        .bind(
          params.id,
          params.clientId,
          params.serviceId,
          params.title,
          params.amountPaise,
          params.dueDate,
          params.dueDate,
          params.notes,
          params.tagsJson,
          params.now,
          params.now
        );

  const itemStmts = params.items.map((item) =>
    db
      .prepare(
        'INSERT INTO payment_obligation_items (id, obligation_id, catalog_service_id, service_name, amount_paise, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .bind(generateHexId(), params.id, item.catalogServiceId, item.serviceName, item.amountPaise, item.sortOrder)
  );
  return [head, ...itemStmts];
}

export async function createObligation(db: D1Database, input: ObligationInput): Promise<Obligation> {
  const clientId = requireTrimmedId(input.clientId, 'client id');
  const rawServiceId = input.serviceId?.trim() ?? '';
  const serviceId = rawServiceId === '' ? null : requireTrimmedId(rawServiceId, 'service id');
  const rawEstimateId = input.estimateId?.trim() ?? '';
  const estimateId = rawEstimateId === '' ? null : requireTrimmedId(rawEstimateId, 'estimate id');
  const title = validateMaxRunes('title', input.title.trim(), MAX_NAME_LEN);
  if (!title) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: obligation title is required');
  }
  const { items, totalPaise } = validateObligationItems(input.items);
  const amountPaise = resolveObligationAmount(input.amountPaise, totalPaise);
  const dueDate = input.dueDate.trim();
  parseISODate(dueDate, 'dueDate');
  const periodTags = validatePeriodTags(input.periodTags);
  const notes = validateMaxRunes('notes', (input.notes ?? '').trim(), MAX_TEXT_LEN);

  const catalogIds = items.map((item) => item.catalogServiceId).filter((v): v is string => v !== null);
  const checks: Promise<unknown>[] = [
    assertClientAndService(db, clientId, serviceId),
    assertCatalogRefsExist(db, catalogIds)
  ];
  if (estimateId) {
    checks.push(assertEstimateMatchesClient(db, estimateId, clientId));
  }
  await Promise.all(checks);

  const id = generateHexId();
  const now = utcNowRFC3339();
  const statements = buildObligationInsertStatements(db, {
    id,
    clientId,
    serviceId,
    estimateId,
    title,
    amountPaise,
    dueDate,
    notes,
    tagsJson: JSON.stringify(periodTags),
    now,
    items
  });

  try {
    const results = await db.batch(statements);
    if (estimateId && Number(results[0]?.meta?.changes ?? 0) === 0) {
      throw new AppError(409, 'CONFLICT', 'estimate belongs to a different client');
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (
      estimateId &&
      (msg.includes('estimate does not belong to client') || msg.includes('FOREIGN KEY constraint failed'))
    ) {
      throw new AppError(409, 'CONFLICT', 'estimate belongs to a different client');
    }
    throw err;
  }

  return getObligationById(db, id);
}

export async function listObligations(
  db: D1Database,
  rawFilter: string,
  clientIdRaw: string,
  limitRaw: number,
  offsetRaw: number,
  asOfDate = todayISODate()
): Promise<ObligationPage> {
  const { limit, offset } = normalizePagination(limitRaw, offsetRaw);
  const normalizedFilter = (rawFilter.trim() || 'all') as ObligationFilter;
  if (!VALID_FILTERS.has(normalizedFilter)) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: unsupported obligation filter');
  }
  assertNoControlChars('client id', clientIdRaw);
  const clientId = clientIdRaw.trim() === '' ? '' : requireTrimmedId(clientIdRaw, 'client id');
  const filterParams = resolveFilterParams(normalizedFilter, asOfDate);
  const spec = clientId !== '' ? OBLIGATIONS_BY_CLIENT_QUERY[normalizedFilter] : OBLIGATIONS_QUERY[normalizedFilter];
  const params = clientId !== '' ? [clientId, ...filterParams] : filterParams;

  const countRow = await db.prepare(spec.count).bind(...params).first<{ total: number }>();
  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { items: [], total: 0, limit, offset };
  }
  const { results } = await db.prepare(spec.select).bind(...params, limit, offset).all<ObligationRow>();
  const breakdowns = await loadBreakdownsForRows(db, results);
  return {
    items: results.map((r) => mapObligationRow(r, asOfDate, breakdowns.get(r.id) ?? [])),
    total,
    limit,
    offset
  };
}

function validatePaymentInput(input: RecordPaymentInput): {
  clientId: string;
  amountPaise: number;
  method: PaymentMethod;
  paidOn: string;
  reference: string;
  notes: string;
  allocations: Array<{ obligationId: string; amountPaise: number }>;
} {
  const clientId = requireTrimmedId(input.clientId, 'client id');
  const amountPaise = validatePositivePaise(input.amountPaise, 'amountPaise');
  if (!VALID_METHODS.has(input.method)) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: unsupported payment method');
  }
  const paidOn = input.paidOn.trim();
  parseISODate(paidOn, 'paidOn');
  const reference = validateMaxRunes('reference', (input.reference ?? '').trim(), MAX_NAME_LEN);
  const notes = validateMaxRunes('notes', (input.notes ?? '').trim(), MAX_TEXT_LEN);

  if (!Array.isArray(input.allocations) || input.allocations.length === 0) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: at least one allocation is required');
  }
  if (input.allocations.length > 25) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: too many allocations in one payment');
  }

  let totalAllocated = 0;
  const seen = new Set<string>();
  const allocations = input.allocations.map((alloc) => {
    const obligationId = requireTrimmedId(alloc.obligationId, 'obligation id');
    if (seen.has(obligationId)) {
      throw new AppError(409, 'CONFLICT', 'duplicate obligation allocation');
    }
    seen.add(obligationId);
    const allocAmount = validatePositivePaise(alloc.amountPaise, 'allocation amountPaise');
    totalAllocated += allocAmount;
    if (totalAllocated > amountPaise) {
      throw new AppError(409, 'CONFLICT', 'allocated total exceeds payment amount');
    }
    return { obligationId, amountPaise: allocAmount };
  });

  return { clientId, amountPaise, method: input.method, paidOn, reference, notes, allocations };
}

interface PaymentObligationSnapshot {
  id: string;
  client_id: string;
  amount_paise: number;
  status: string;
  paid_paise: number;
}

function validateAllocationSnapshot(
  row: PaymentObligationSnapshot | undefined,
  clientId: string,
  allocAmount: number
): void {
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'obligation not found');
  }
  if (row.client_id !== clientId) {
    throw new AppError(409, 'CONFLICT', 'obligation belongs to a different client');
  }
  if (row.status === 'void' || row.status === 'paid') {
    throw new AppError(409, 'CONFLICT', 'cannot allocate payment to a non-open obligation');
  }
  const outstanding = Number(row.amount_paise) - Number(row.paid_paise);
  if (allocAmount > outstanding) {
    throw new AppError(409, 'CONFLICT', 'allocation exceeds obligation outstanding amount');
  }
}

export async function recordPayment(db: D1Database, input: RecordPaymentInput): Promise<Transaction> {
  const clean = validatePaymentInput(input);
  const obligationIds = clean.allocations.map((a) => a.obligationId);

  const [{ clientName }, { results: obligationRows }] = await Promise.all([
    assertClientAndService(db, clean.clientId, null),
    db
      .prepare(OBLIGATIONS_FOR_PAYMENT_SELECT)
      .bind(JSON.stringify(obligationIds))
      .all<PaymentObligationSnapshot>()
  ]);

  const byId = new Map(obligationRows.map((row) => [row.id, row]));
  const txId = generateHexId();
  const now = utcNowRFC3339();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        "INSERT INTO transactions (id, client_id, amount_paise, method, paid_on, reference, notes, status, void_reason, voided_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'recorded', '', '', ?)"
      )
      .bind(txId, clean.clientId, clean.amountPaise, clean.method, clean.paidOn, clean.reference, clean.notes, now)
  ];

  for (const alloc of clean.allocations) {
    validateAllocationSnapshot(byId.get(alloc.obligationId), clean.clientId, alloc.amountPaise);
    statements.push(
      db
        .prepare('INSERT INTO payment_allocations (id, transaction_id, obligation_id, amount_paise, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(generateHexId(), txId, alloc.obligationId, alloc.amountPaise, now),
      db
        .prepare(RECALC_OPEN_OBLIGATION_STATUS_SQL)
        .bind(now, alloc.obligationId)
    );
  }

  try {
    await db.batch(statements);
  } catch (err) {
    mapConflictError(err);
  }

  return {
    id: txId,
    clientId: clean.clientId,
    clientName,
    amountPaise: clean.amountPaise,
    method: clean.method,
    paidOn: clean.paidOn,
    reference: clean.reference,
    notes: clean.notes,
    status: 'recorded',
    voidReason: '',
    voidedAt: '',
    createdAt: now
  };
}

export async function voidTransaction(db: D1Database, rawId: string, rawReason: string): Promise<Transaction> {
  const id = requireTrimmedId(rawId, 'transaction id');
  const reason = validateMaxRunes('reason', rawReason.trim(), MAX_TEXT_LEN);

  const existing = await db
    .prepare(
      'SELECT t.id, t.client_id, c.name AS client_name, t.amount_paise, t.method, t.paid_on, t.reference, t.notes, t.status, t.void_reason, t.voided_at, t.created_at FROM transactions t JOIN clients c ON c.id = t.client_id WHERE t.id = ?'
    )
    .bind(id)
    .first<TransactionRow>();
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'transaction not found');
  }
  if (existing.status === 'voided') {
    throw new AppError(409, 'CONFLICT', 'transaction is already voided');
  }

  const { results: allocs } = await db
    .prepare('SELECT DISTINCT obligation_id FROM payment_allocations WHERE transaction_id = ?')
    .bind(id)
    .all<{ obligation_id: string }>();

  const now = utcNowRFC3339();
  const statements: D1PreparedStatement[] = [
    db
      .prepare("UPDATE transactions SET status = 'voided', void_reason = ?, voided_at = ? WHERE id = ? AND status = 'recorded'")
      .bind(reason, now, id)
  ];

  for (const a of allocs) {
    statements.push(db.prepare(RECALC_NON_VOID_OBLIGATION_STATUS_SQL).bind(now, a.obligation_id));
  }

  let batchResults: D1Result[];
  try {
    batchResults = await db.batch(statements);
  } catch (err) {
    mapConflictError(err);
  }
  if (Number(batchResults[0]?.meta?.changes ?? 0) === 0) {
    throw new AppError(409, 'CONFLICT', 'transaction is already voided');
  }

  return mapTransactionRow({
    ...existing,
    status: 'voided',
    void_reason: reason,
    voided_at: now
  });
}

export async function extendObligation(
  db: D1Database,
  rawId: string,
  rawNewDueDate: string,
  rawReason: string
): Promise<{ obligation: Obligation; extension: Extension }> {
  const id = requireTrimmedId(rawId, 'obligation id');
  const newDueDate = rawNewDueDate.trim();
  parseISODate(newDueDate, 'newDueDate');
  const reason = validateMaxRunes('reason', rawReason.trim(), MAX_TEXT_LEN);

  const row = await db.prepare(OBLIGATION_BY_ID_SELECT).bind(id).first<ObligationRow>();
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'obligation not found');
  }
  if (row.status === 'paid' || row.status === 'void') {
    throw new AppError(409, 'CONFLICT', 'cannot extend a paid or void obligation');
  }
  if (newDueDate <= row.due_date) {
    throw new AppError(409, 'CONFLICT', 'newDueDate must be later than current dueDate');
  }

  const extId = generateHexId();
  const now = utcNowRFC3339();
  try {
    const batchResults = await db.batch([
      db
        .prepare('INSERT INTO extensions (id, obligation_id, previous_due_date, new_due_date, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(extId, id, row.due_date, newDueDate, reason, now),
      db
        .prepare("UPDATE payment_obligations SET due_date = ?, updated_at = ? WHERE id = ? AND status IN ('pending', 'partial') AND due_date = ?")
        .bind(newDueDate, now, id, row.due_date)
    ]);
    if (Number(batchResults[1]?.meta?.changes ?? 0) === 0) {
      throw new AppError(409, 'CONFLICT', 'obligation cannot be extended due to a concurrent state change');
    }
  } catch (err) {
    mapConflictError(err);
  }

  const breakdowns = await loadBreakdownsForRows(db, [row]);
  return {
    obligation: mapObligationRow(
      {
        ...row,
        due_date: newDueDate,
        extension_count: Number(row.extension_count) + 1,
        updated_at: now
      },
      todayISODate(),
      breakdowns.get(row.id) ?? []
    ),
    extension: {
      id: extId,
      obligationId: id,
      previousDueDate: row.due_date,
      newDueDate,
      reason,
      createdAt: now
    }
  };
}

export async function listTransactions(
  db: D1Database,
  clientIdRaw: string,
  limitRaw: number,
  offsetRaw: number
): Promise<TransactionPage> {
  const { limit, offset } = normalizePagination(limitRaw, offsetRaw);
  assertNoControlChars('client id', clientIdRaw);
  const clientId = clientIdRaw.trim() === '' ? '' : requireTrimmedId(clientIdRaw, 'client id');

  if (clientId !== '') {
    const countRow = await db
      .prepare('SELECT COUNT(*) AS total FROM transactions WHERE client_id = ?')
      .bind(clientId)
      .first<{ total: number }>();
    const total = Number(countRow?.total ?? 0);
    if (total === 0) {
      return { items: [], total: 0, limit, offset };
    }
    const { results } = await db
      .prepare(
        'SELECT t.id, t.client_id, c.name AS client_name, t.amount_paise, t.method, t.paid_on, t.reference, t.notes, t.status, t.void_reason, t.voided_at, t.created_at FROM transactions t JOIN clients c ON c.id = t.client_id WHERE t.client_id = ? ORDER BY t.paid_on DESC, t.created_at DESC, t.id LIMIT ? OFFSET ?'
      )
      .bind(clientId, limit, offset)
      .all<TransactionRow>();
    return { items: results.map(mapTransactionRow), total, limit, offset };
  }

  const countRow = await db.prepare('SELECT COUNT(*) AS total FROM transactions').first<{ total: number }>();
  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { items: [], total: 0, limit, offset };
  }
  const { results } = await db
    .prepare(
      'SELECT t.id, t.client_id, c.name AS client_name, t.amount_paise, t.method, t.paid_on, t.reference, t.notes, t.status, t.void_reason, t.voided_at, t.created_at FROM transactions t JOIN clients c ON c.id = t.client_id ORDER BY t.paid_on DESC, t.created_at DESC, t.id LIMIT ? OFFSET ?'
    )
    .bind(limit, offset)
    .all<TransactionRow>();
  return { items: results.map(mapTransactionRow), total, limit, offset };
}

export async function getOverviewSummary(db: D1Database, now: Date = new Date()): Promise<OverviewSummary> {
  const asOfDate = todayISODate(now);
  const dueSoonEnd = addDaysISO(asOfDate, DEFAULT_DUE_SOON_DAYS);
  const recentStart = addDaysISO(asOfDate, -30);

  const [overduePage, dueSoonPage, recentTxRow, clientCountRow, estCountRow, balanceRows, totalsRow, recentTxPage] =
    await Promise.all([
      listObligations(db, 'overdue', '', 5, 0, asOfDate),
      listObligations(db, 'due_soon', '', 5, 0, asOfDate),
      db
        .prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_paise), 0) AS sum_paise FROM transactions WHERE status = 'recorded' AND paid_on >= ? AND paid_on <= ?")
        .bind(recentStart, asOfDate)
        .first<{ cnt: number; sum_paise: number }>(),
      db.prepare("SELECT COUNT(*) AS cnt FROM clients WHERE status = 'active'").first<{ cnt: number }>(),
      db.prepare("SELECT COUNT(*) AS cnt FROM estimates WHERE status IN ('draft', 'sent', 'approved')").first<{ cnt: number }>(),
      db
        .prepare(
          "SELECT o.client_id, c.name AS client_name, SUM(MAX(o.amount_paise - COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = o.id AND t.status = 'recorded'), 0), 0)) AS outstanding_paise, SUM(CASE WHEN o.due_date < ? THEN 1 ELSE 0 END) AS overdue_count FROM payment_obligations o JOIN clients c ON c.id = o.client_id WHERE o.status IN ('pending', 'partial') GROUP BY o.client_id, c.name HAVING outstanding_paise > 0 ORDER BY outstanding_paise DESC LIMIT 10"
        )
        .bind(asOfDate)
        .all<{ client_id: string; client_name: string; outstanding_paise: number; overdue_count: number }>(),
      db
        .prepare(
          "SELECT COALESCE(SUM(CASE WHEN o.due_date < ? THEN MAX(o.amount_paise - COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = o.id AND t.status = 'recorded'), 0), 0) ELSE 0 END), 0) AS overdue_paise, COALESCE(SUM(CASE WHEN o.due_date >= ? AND o.due_date <= ? THEN MAX(o.amount_paise - COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = o.id AND t.status = 'recorded'), 0), 0) ELSE 0 END), 0) AS due_soon_paise, COALESCE(SUM(MAX(o.amount_paise - COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = o.id AND t.status = 'recorded'), 0), 0)), 0) AS outstanding_paise FROM payment_obligations o WHERE o.status IN ('pending', 'partial')"
        )
        .bind(asOfDate, asOfDate, dueSoonEnd)
        .first<{ overdue_paise: number; due_soon_paise: number; outstanding_paise: number }>(),
      listTransactions(db, '', 5, 0)
    ]);

  const clientBalances: ClientBalanceSummary[] = balanceRows.results.map((r) => ({
    clientId: r.client_id,
    clientName: r.client_name,
    outstandingPaise: Number(r.outstanding_paise),
    overdueCount: Number(r.overdue_count)
  }));

  return {
    asOfDate,
    dueSoonDays: DEFAULT_DUE_SOON_DAYS,
    overdueCount: overduePage.total,
    overduePaise: Number(totalsRow?.overdue_paise ?? 0),
    dueSoonCount: dueSoonPage.total,
    dueSoonPaise: Number(totalsRow?.due_soon_paise ?? 0),
    recentReceivedCount: Number(recentTxRow?.cnt ?? 0),
    recentReceivedPaise: Number(recentTxRow?.sum_paise ?? 0),
    outstandingPaise: Number(totalsRow?.outstanding_paise ?? 0),
    activeClientsCount: Number(clientCountRow?.cnt ?? 0),
    pendingEstimatesCount: Number(estCountRow?.cnt ?? 0),
    overdueObligations: overduePage.items,
    dueSoonObligations: dueSoonPage.items,
    recentTransactions: recentTxPage.items,
    clientBalances
  };
}
