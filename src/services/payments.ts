import type {
  ClientBalanceSummary,
  Extension,
  Obligation,
  ObligationFilter,
  ObligationInput,
  ObligationPage,
  ObligationStatus,
  OverviewSummary,
  PaymentMethod,
  RecordPaymentInput,
  Transaction,
  TransactionPage,
  TransactionStatus
} from '../../shared/types';
import { generateHexId, normalizePagination, utcNowRFC3339 } from '../lib/db';
import { addDaysISO, DEFAULT_DUE_SOON_DAYS, diffDaysISO, parseISODate, todayISODate } from '../lib/recurrence';
import { MAX_NAME_LEN, MAX_TEXT_LEN, requireTrimmedId, validateMaxRunes } from '../lib/validation';
import { AppError } from '../middleware/errors';
import { assertClientAndService, validatePositivePaise } from './agreements';

const VALID_METHODS = new Set<string>(['cash', 'bank_transfer', 'upi', 'card', 'other']);
const VALID_FILTERS = new Set<string>(['all', 'overdue', 'due_soon', 'upcoming', 'partial', 'paid', 'void']);

interface ObligationRow {
  id: string;
  client_id: string;
  client_name: string;
  service_id: string | null;
  service_name: string | null;
  agreement_id: string | null;
  title: string;
  amount_paise: number;
  paid_paise: number;
  original_due_date: string;
  due_date: string;
  status: string;
  notes: string;
  extension_count: number;
  created_at: string;
  updated_at: string;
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
  "SELECT o.id, o.client_id, c.name AS client_name, o.service_id, s.name AS service_name, o.agreement_id, o.title, o.amount_paise, COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = o.id AND t.status = 'recorded'), 0) AS paid_paise, o.original_due_date, o.due_date, o.status, o.notes, (SELECT COUNT(*) FROM extensions e WHERE e.obligation_id = o.id) AS extension_count, o.created_at, o.updated_at FROM payment_obligations o JOIN clients c ON c.id = o.client_id LEFT JOIN services s ON s.id = o.service_id ";

const OBLIGATIONS_QUERY: Record<ObligationFilter, { count: string; select: string }> = {
  all: {
    count: 'SELECT COUNT(*) AS total FROM payment_obligations o',
    select: `${OBLIGATION_BASE_SELECT}ORDER BY o.due_date ASC, o.id LIMIT ? OFFSET ?`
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

const OBLIGATIONS_FOR_PAYMENT_SELECT =
  "SELECT o.id, o.client_id, o.amount_paise, o.status, COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = o.id AND t.status = 'recorded'), 0) AS paid_paise FROM payment_obligations o WHERE o.id IN (SELECT value FROM json_each(?))";

const RECALC_OPEN_OBLIGATION_STATUS_SQL =
  "UPDATE payment_obligations SET status = CASE WHEN status = 'void' THEN 'void' WHEN COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = payment_obligations.id AND t.status = 'recorded'), 0) >= amount_paise THEN 'paid' WHEN COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = payment_obligations.id AND t.status = 'recorded'), 0) > 0 THEN 'partial' ELSE 'pending' END, updated_at = ? WHERE id = ? AND status IN ('pending', 'partial')";

const RECALC_NON_VOID_OBLIGATION_STATUS_SQL =
  "UPDATE payment_obligations SET status = CASE WHEN status = 'void' THEN 'void' WHEN COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = payment_obligations.id AND t.status = 'recorded'), 0) >= amount_paise THEN 'paid' WHEN COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = payment_obligations.id AND t.status = 'recorded'), 0) > 0 THEN 'partial' ELSE 'pending' END, updated_at = ? WHERE id = ? AND status != 'void'";

function mapConflictError(err: unknown): never {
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

function mapObligationRow(row: ObligationRow, asOfDate: string): Obligation {
  const amountPaise = Number(row.amount_paise);
  const paidPaise = Number(row.paid_paise);
  const outstandingPaise = row.status === 'void' ? 0 : Math.max(amountPaise - paidPaise, 0);
  const isOpen = row.status === 'pending' || row.status === 'partial';
  const overdueDays = isOpen && row.due_date < asOfDate ? diffDaysISO(asOfDate, row.due_date) : 0;

  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    serviceId: row.service_id ?? null,
    serviceName: row.service_name ?? '',
    agreementId: row.agreement_id ?? null,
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

export async function createObligation(db: D1Database, input: ObligationInput): Promise<Obligation> {
  const clientId = requireTrimmedId(input.clientId, 'client id');
  const rawServiceId = input.serviceId?.trim() ?? '';
  const serviceId = rawServiceId === '' ? null : requireTrimmedId(rawServiceId, 'service id');
  const title = validateMaxRunes('title', input.title.trim(), MAX_NAME_LEN);
  if (!title) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: obligation title is required');
  }
  const amountPaise = validatePositivePaise(input.amountPaise, 'amountPaise');
  const dueDate = input.dueDate.trim();
  parseISODate(dueDate, 'dueDate');
  const notes = validateMaxRunes('notes', (input.notes ?? '').trim(), MAX_TEXT_LEN);

  const { clientName, serviceName } = await assertClientAndService(db, clientId, serviceId);
  const id = generateHexId();
  const now = utcNowRFC3339();

  await db
    .prepare(
      'INSERT INTO payment_obligations (id, client_id, service_id, agreement_id, title, amount_paise, original_due_date, due_date, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(id, clientId, serviceId, null, title, amountPaise, dueDate, dueDate, 'pending', notes, now, now)
    .run();

  return mapObligationRow(
    {
      id,
      client_id: clientId,
      client_name: clientName,
      service_id: serviceId,
      service_name: serviceName,
      agreement_id: null,
      title,
      amount_paise: amountPaise,
      paid_paise: 0,
      original_due_date: dueDate,
      due_date: dueDate,
      status: 'pending',
      notes,
      extension_count: 0,
      created_at: now,
      updated_at: now
    },
    todayISODate()
  );
}

export async function listObligations(
  db: D1Database,
  rawFilter: string,
  clientIdRaw: string,
  limitRaw: number,
  offsetRaw: number
): Promise<ObligationPage> {
  const { limit, offset } = normalizePagination(limitRaw, offsetRaw);
  const asOfDate = todayISODate();
  const normalizedFilter = (rawFilter.trim() || 'all') as ObligationFilter;
  if (!VALID_FILTERS.has(normalizedFilter)) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: unsupported obligation filter');
  }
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
  return { items: results.map((r) => mapObligationRow(r, asOfDate)), total, limit, offset };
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
        'INSERT INTO transactions (id, client_id, amount_paise, method, paid_on, reference, notes, status, void_reason, voided_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(txId, clean.clientId, clean.amountPaise, clean.method, clean.paidOn, clean.reference, clean.notes, 'recorded', '', '', now)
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

  const row = await db
    .prepare(OBLIGATION_BY_ID_SELECT)
    .bind(id)
    .first<ObligationRow>();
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

  return {
    obligation: mapObligationRow(
      {
        ...row,
        due_date: newDueDate,
        extension_count: Number(row.extension_count) + 1,
        updated_at: now
      },
      todayISODate()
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

  const [overduePage, dueSoonPage, recentTxRow, clientCountRow, balanceRows, totalsRow, recentTxPage] = await Promise.all([
    listObligations(db, 'overdue', '', 5, 0),
    listObligations(db, 'due_soon', '', 5, 0),
    db
      .prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_paise), 0) AS sum_paise FROM transactions WHERE status = 'recorded' AND paid_on >= ? AND paid_on <= ?")
      .bind(recentStart, asOfDate)
      .first<{ cnt: number; sum_paise: number }>(),
    db.prepare("SELECT COUNT(*) AS cnt FROM clients WHERE status = 'active'").first<{ cnt: number }>(),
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
    overdueObligations: overduePage.items,
    dueSoonObligations: dueSoonPage.items,
    recentTransactions: recentTxPage.items,
    clientBalances
  };
}
