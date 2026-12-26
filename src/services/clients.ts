import type {
  Client,
  ClientInput,
  ClientPage,
  ExtendClientInput,
  ExtendClientResult,
  Extension,
  ListClientsFilter,
  Transaction,
  UnblockClientInput,
  UnblockClientPaymentInput,
  UnblockClientResult,
  UnblockPaymentMethod
} from '../../shared/types';
import { parseISODate, todayISODate } from '../lib/dates';
import { generateHexId, normalizePagination, utcNowRFC3339 } from '../lib/db';
import {
  assertNoControlChars,
  isValidBareEmail,
  MAX_EMAIL_BYTES,
  MAX_NAME_LEN,
  MAX_PHONE_LEN,
  MAX_TEXT_LEN,
  requireTrimmedId,
  runeLength,
  validateMaxRunes
} from '../lib/validation';
import { AppError } from '../middleware/errors';
import { mapConflictError, RECALC_OPEN_OBLIGATION_STATUS_SQL } from './payments';

const UNBLOCK_METHODS = new Set<string>(['upi', 'cash', 'bank_transfer', 'other']);
const MAX_BATCH_OBLIGATIONS = 45;
const INVISIBLE_OR_CTRL_RE = /[\u0000-\u001f\u007f-\u009f\p{Cf}\u2800\u3164\u115f\u1160\uffa0]/u;
const HAS_VISIBLE_ALNUM_RE = /[\p{L}\p{N}]/u;

interface ClientRow {
  id: string;
  name: string;
  contact_name: string;
  email: string;
  phone: string;
  notes: string;
  status: string;
  is_blocked: number;
  blocked_at: string;
  block_reason: string;
  pending_obligations_count: number;
  pending_balance_paise: number;
  created_at: string;
  updated_at: string;
}

interface OpenObligationRow {
  id: string;
  title: string;
  due_date: string;
  amount_paise: number;
  paid_paise: number;
}

const CLIENT_BASE_SELECT =
  "SELECT c.id, c.name, c.contact_name, c.email, c.phone, c.notes, c.status, c.is_blocked, c.blocked_at, c.block_reason, (SELECT COUNT(*) FROM payment_obligations o WHERE o.client_id = c.id AND o.status IN ('pending', 'partial')) AS pending_obligations_count, COALESCE((SELECT SUM(MAX(o.amount_paise - COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = o.id AND t.status = 'recorded'), 0), 0)) FROM payment_obligations o WHERE o.client_id = c.id AND o.status IN ('pending', 'partial')), 0) AS pending_balance_paise, c.created_at, c.updated_at FROM clients c ";

const CLIENT_BY_ID_SELECT = CLIENT_BASE_SELECT + 'WHERE c.id = ?';

const SEARCH_PREDICATE =
  '(instr(lower(c.name), lower(?)) > 0 OR instr(lower(c.contact_name), lower(?)) > 0 OR instr(lower(c.email), lower(?)) > 0)';

const CLIENT_ORDER_PAGE = 'ORDER BY c.name COLLATE NOCASE, c.id LIMIT ? OFFSET ?';

const CLIENT_LIST_QUERIES = {
  all: {
    count: 'SELECT COUNT(*) AS total FROM clients c',
    select: CLIENT_BASE_SELECT + CLIENT_ORDER_PAGE
  },
  status: {
    count: 'SELECT COUNT(*) AS total FROM clients c WHERE c.status = ?',
    select: CLIENT_BASE_SELECT + 'WHERE c.status = ? ' + CLIENT_ORDER_PAGE
  },
  blocked: {
    count: 'SELECT COUNT(*) AS total FROM clients c WHERE c.is_blocked = 1',
    select: CLIENT_BASE_SELECT + 'WHERE c.is_blocked = 1 ' + CLIENT_ORDER_PAGE
  },
  search: {
    count: 'SELECT COUNT(*) AS total FROM clients c WHERE ' + SEARCH_PREDICATE,
    select: CLIENT_BASE_SELECT + 'WHERE ' + SEARCH_PREDICATE + ' ' + CLIENT_ORDER_PAGE
  },
  status_search: {
    count: 'SELECT COUNT(*) AS total FROM clients c WHERE c.status = ? AND ' + SEARCH_PREDICATE,
    select: CLIENT_BASE_SELECT + 'WHERE c.status = ? AND ' + SEARCH_PREDICATE + ' ' + CLIENT_ORDER_PAGE
  },
  blocked_search: {
    count: 'SELECT COUNT(*) AS total FROM clients c WHERE c.is_blocked = 1 AND ' + SEARCH_PREDICATE,
    select: CLIENT_BASE_SELECT + 'WHERE c.is_blocked = 1 AND ' + SEARCH_PREDICATE + ' ' + CLIENT_ORDER_PAGE
  }
} as const;

const OPEN_OBLIGATIONS_SELECT =
  "SELECT o.id, o.title, o.due_date, o.amount_paise, COALESCE((SELECT SUM(pa.amount_paise) FROM payment_allocations pa JOIN transactions t ON t.id = pa.transaction_id WHERE pa.obligation_id = o.id AND t.status = 'recorded'), 0) AS paid_paise FROM payment_obligations o WHERE o.client_id = ? AND o.status IN ('pending', 'partial') ORDER BY o.due_date ASC, o.id LIMIT 46";

function mapClientRow(row: ClientRow): Client {
  return {
    id: row.id,
    name: row.name,
    contactName: row.contact_name,
    email: row.email,
    phone: row.phone,
    notes: row.notes,
    status: row.status,
    isBlocked: Number(row.is_blocked) === 1,
    blockedAt: row.blocked_at ?? '',
    blockReason: row.block_reason ?? '',
    pendingObligationsCount: Number(row.pending_obligations_count ?? 0),
    pendingBalancePaise: Number(row.pending_balance_paise ?? 0),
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
    if (runeLength(email) > MAX_EMAIL_BYTES) {
      throw new AppError(400, 'INVALID_INPUT', `invalid input: email exceeds ${MAX_EMAIL_BYTES} characters`);
    }
    if (!isValidBareEmail(email)) {
      throw new AppError(400, 'INVALID_INPUT', 'invalid input: email format is invalid');
    }
  }
  return { name, contactName, email, phone, notes };
}

function buildClientsQuery(filter: ListClientsFilter): {
  countSql: string;
  selectSql: string;
  params: string[];
} {
  const status = filter.status.trim();
  if (status !== 'all' && status !== 'active' && status !== 'archived' && status !== 'blocked') {
    throw new AppError(
      400,
      'INVALID_STATUS',
      'invalid status: client status filter must be "all", "active", "archived", or "blocked"'
    );
  }
  if (runeLength(filter.search) > MAX_NAME_LEN) {
    throw new AppError(400, 'INVALID_INPUT', `invalid input: search query exceeds ${MAX_NAME_LEN} characters`);
  }
  const search = filter.search.trim();
  const hasSearch = search !== '';

  if (status === 'blocked') {
    const q = hasSearch ? CLIENT_LIST_QUERIES.blocked_search : CLIENT_LIST_QUERIES.blocked;
    return { countSql: q.count, selectSql: q.select, params: hasSearch ? [search, search, search] : [] };
  }
  if (status === 'active' || status === 'archived') {
    const q = hasSearch ? CLIENT_LIST_QUERIES.status_search : CLIENT_LIST_QUERIES.status;
    return {
      countSql: q.count,
      selectSql: q.select,
      params: hasSearch ? [status, search, search, search] : [status]
    };
  }
  const q = hasSearch ? CLIENT_LIST_QUERIES.search : CLIENT_LIST_QUERIES.all;
  return { countSql: q.count, selectSql: q.select, params: hasSearch ? [search, search, search] : [] };
}

export async function listClients(db: D1Database, filter: ListClientsFilter): Promise<ClientPage> {
  const { limit, offset } = normalizePagination(filter.limit, filter.offset);
  const { countSql, selectSql, params } = buildClientsQuery(filter);

  const countRow = await db.prepare(countSql).bind(...params).first<{ total: number }>();
  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { items: [], total: 0, limit, offset };
  }

  const { results } = await db.prepare(selectSql).bind(...params, limit, offset).all<ClientRow>();
  return { items: results.map(mapClientRow), total, limit, offset };
}

export async function getClient(db: D1Database, rawId: string): Promise<Client> {
  const id = requireTrimmedId(rawId, 'client id');
  const row = await db.prepare(CLIENT_BY_ID_SELECT).bind(id).first<ClientRow>();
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
      `INSERT INTO clients (id, name, contact_name, email, phone, notes, status, is_blocked, blocked_at, block_reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', 0, '', '', ?, ?)`
    )
    .bind(id, input.name, input.contactName, input.email, input.phone, input.notes, now, now)
    .run();
  return {
    id,
    ...input,
    status: 'active',
    isBlocked: false,
    blockedAt: '',
    blockReason: '',
    pendingObligationsCount: 0,
    pendingBalancePaise: 0,
    createdAt: now,
    updatedAt: now
  };
}

export async function updateClient(db: D1Database, rawId: string, rawInput: ClientInput): Promise<Client> {
  const id = requireTrimmedId(rawId, 'client id');
  const input = validateClientInput(rawInput);
  const now = utcNowRFC3339();
  const res = await db
    .prepare(
      `UPDATE clients
       SET name = ?, contact_name = ?, email = ?, phone = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    )
    .bind(input.name, input.contactName, input.email, input.phone, input.notes, now, id)
    .run();
  if (Number(res.meta?.changes ?? 0) === 0) {
    throw new AppError(404, 'NOT_FOUND', 'record not found');
  }
  return getClient(db, id);
}

export async function setClientStatus(db: D1Database, rawId: string, rawStatus: string): Promise<Client> {
  const id = requireTrimmedId(rawId, 'client id');
  const status = rawStatus.trim();
  if (status !== 'active' && status !== 'archived') {
    throw new AppError(400, 'INVALID_STATUS', 'invalid status: client status must be "active" or "archived"');
  }
  const now = utcNowRFC3339();
  const res = await db
    .prepare('UPDATE clients SET status = ?, updated_at = ? WHERE id = ?')
    .bind(status, now, id)
    .run();
  if (Number(res.meta?.changes ?? 0) === 0) {
    throw new AppError(404, 'NOT_FOUND', 'record not found');
  }
  return getClient(db, id);
}

async function getOpenObligationsForClient(db: D1Database, clientId: string): Promise<OpenObligationRow[]> {
  const { results } = await db.prepare(OPEN_OBLIGATIONS_SELECT).bind(clientId).all<OpenObligationRow>();
  return results;
}

function validateUnblockPayment(raw: UnblockClientPaymentInput): {
  method: UnblockPaymentMethod;
  reference: string;
  paidOn: string;
  notes: string;
} {
  if (!UNBLOCK_METHODS.has(raw.method)) {
    throw new AppError(
      400,
      'INVALID_INPUT',
      'invalid input: unblock payment method must be upi, cash, bank_transfer, or other'
    );
  }
  const rawRef = raw.reference ?? '';
  assertNoControlChars('reference', rawRef);
  if (INVISIBLE_OR_CTRL_RE.test(rawRef)) {
    throw new AppError(
      400,
      'INVALID_INPUT',
      'invalid input: reference contains unsupported control or invisible characters'
    );
  }
  const reference = validateMaxRunes('reference', rawRef.trim(), MAX_NAME_LEN);
  if (raw.method === 'cash' && reference !== '') {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: reference number must be empty for cash payments');
  }
  if (raw.method !== 'cash' && (reference === '' || !HAS_VISIBLE_ALNUM_RE.test(reference))) {
    throw new AppError(
      400,
      'INVALID_INPUT',
      'invalid input: reference number is required for UPI, Bank transfer, and Other payments'
    );
  }
  const paidOn = (raw.paidOn ?? todayISODate()).trim();
  parseISODate(paidOn, 'paidOn');
  const notes = validateMaxRunes('notes', (raw.notes ?? '').trim(), MAX_TEXT_LEN);
  return { method: raw.method, reference, paidOn, notes };
}

export async function blockClient(db: D1Database, rawId: string, rawReason = ''): Promise<Client> {
  const id = requireTrimmedId(rawId, 'client id');
  const reason = validateMaxRunes('block reason', rawReason.trim(), MAX_TEXT_LEN);
  const existing = await getClient(db, id);

  if (existing.status !== 'active') {
    throw new AppError(409, 'CONFLICT', 'only active clients can be blocked');
  }
  if (existing.isBlocked) {
    throw new AppError(409, 'CONFLICT', 'client is already blocked');
  }
  if ((existing.pendingObligationsCount ?? 0) === 0) {
    throw new AppError(409, 'CONFLICT', 'cannot block a client with no pending or partial payments');
  }

  const now = utcNowRFC3339();
  const res = await db
    .prepare(
      `UPDATE clients
       SET is_blocked = 1, blocked_at = ?, block_reason = ?, updated_at = ?
       WHERE id = ?
         AND status = 'active'
         AND is_blocked = 0
         AND EXISTS (
           SELECT 1 FROM payment_obligations
           WHERE client_id = ? AND status IN ('pending', 'partial')
         )`
    )
    .bind(now, reason, now, id, id)
    .run();

  if (Number(res.meta?.changes ?? 0) === 0) {
    throw new AppError(409, 'CONFLICT', 'client cannot be blocked due to a concurrent state change');
  }

  return {
    ...existing,
    isBlocked: true,
    blockedAt: now,
    blockReason: reason,
    updatedAt: now
  };
}

async function unblockWithoutPayment(
  db: D1Database,
  client: Client,
  openObligations: OpenObligationRow[]
): Promise<UnblockClientResult> {
  if (openObligations.length > 0) {
    throw new AppError(
      409,
      'CONFLICT',
      `cannot unblock client while ${openObligations.length} pending or partial payment(s) remain`
    );
  }
  const now = utcNowRFC3339();
  const res = await db
    .prepare(
      `UPDATE clients
       SET is_blocked = 0, blocked_at = '', block_reason = '', updated_at = ?
       WHERE id = ?
         AND is_blocked = 1
         AND NOT EXISTS (
           SELECT 1 FROM payment_obligations
           WHERE client_id = ? AND status IN ('pending', 'partial')
         )`
    )
    .bind(now, client.id, client.id)
    .run();

  if (Number(res.meta?.changes ?? 0) === 0) {
    throw new AppError(409, 'CONFLICT', 'client cannot be unblocked due to a concurrent state change');
  }
  return {
    client: {
      ...client,
      isBlocked: false,
      blockedAt: '',
      blockReason: '',
      pendingObligationsCount: 0,
      pendingBalancePaise: 0,
      updatedAt: now
    },
    transaction: null
  };
}

function mapClientBatchError(err: unknown, conflictMessage: string): never {
  const msg = err instanceof Error ? err.message : '';
  if (msg.includes('CHECK constraint failed') || msg.includes('CONFLICT_CLIENT_MISMATCH')) {
    throw new AppError(409, 'CONFLICT', conflictMessage);
  }
  mapConflictError(err);
}

interface UnblockPaymentBatchParams {
  clientId: string;
  txId: string;
  totalAmountPaise: number;
  clean: { method: UnblockPaymentMethod; reference: string; paidOn: string; notes: string };
  allocations: Array<{ obligationId: string; amountPaise: number }>;
  now: string;
}

function buildUnblockPaymentStatements(db: D1Database, params: UnblockPaymentBatchParams): D1PreparedStatement[] {
  const { clientId, txId, totalAmountPaise, clean, allocations, now } = params;
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO transactions (id, client_id, amount_paise, method, paid_on, reference, notes, status, void_reason, voided_at, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, 'recorded', '', '', ?
         WHERE EXISTS (SELECT 1 FROM clients WHERE id = ? AND is_blocked = 1)`
      )
      .bind(txId, clientId, totalAmountPaise, clean.method, clean.paidOn, clean.reference, clean.notes, now, clientId)
  ];

  for (const alloc of allocations) {
    statements.push(
      db
        .prepare(
          'INSERT INTO payment_allocations (id, transaction_id, obligation_id, amount_paise, created_at) VALUES (?, ?, ?, ?, ?)'
        )
        .bind(generateHexId(), txId, alloc.obligationId, alloc.amountPaise, now),
      db.prepare(RECALC_OPEN_OBLIGATION_STATUS_SQL).bind(now, alloc.obligationId)
    );
  }

  // Assigning is_blocked = -1 deliberately violates CHECK (is_blocked IN (0, 1))
  // so D1 aborts and rolls back the entire db.batch() if concurrent state changed.
  statements.push(
    db
      .prepare(
        `UPDATE clients
         SET is_blocked = CASE
               WHEN EXISTS (SELECT 1 FROM payment_obligations WHERE client_id = ? AND status IN ('pending', 'partial')) THEN -1
               WHEN is_blocked = 0 THEN -1
               ELSE 0
             END,
             blocked_at = '',
             block_reason = '',
             updated_at = ?
         WHERE id = ?`
      )
      .bind(clientId, now, clientId)
  );
  return statements;
}

async function unblockWithPayment(
  db: D1Database,
  client: Client,
  openObligations: OpenObligationRow[],
  rawPayment: UnblockClientPaymentInput
): Promise<UnblockClientResult> {
  const clean = validateUnblockPayment(rawPayment);
  if (openObligations.length === 0) {
    throw new AppError(409, 'CONFLICT', 'no pending payments remain; unblock client without payment details');
  }
  if (openObligations.length > MAX_BATCH_OBLIGATIONS) {
    throw new AppError(409, 'CONFLICT', 'too many pending obligations to settle in one batch; pay individually first');
  }

  let totalAmountPaise = 0;
  const allocations = openObligations.map((ob) => {
    const outstanding = Number(ob.amount_paise) - Number(ob.paid_paise);
    if (outstanding <= 0) {
      throw new AppError(409, 'CONFLICT', 'pending obligation balance is inconsistent; reload and retry');
    }
    totalAmountPaise += outstanding;
    return { obligationId: ob.id, amountPaise: outstanding };
  });

  const txId = generateHexId();
  const now = utcNowRFC3339();
  const statements = buildUnblockPaymentStatements(db, {
    clientId: client.id,
    txId,
    totalAmountPaise,
    clean,
    allocations,
    now
  });

  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (err) {
    mapClientBatchError(err, 'client state or pending obligations changed concurrently; reload and retry');
  }
  const unblockChanges = Number(results[results.length - 1]?.meta?.changes ?? 0);
  if (Number(results[0]?.meta?.changes ?? 0) === 0 || unblockChanges === 0) {
    throw new AppError(409, 'CONFLICT', 'client cannot be unblocked due to a concurrent state change');
  }

  const transaction: Transaction = {
    id: txId,
    clientId: client.id,
    clientName: client.name,
    amountPaise: totalAmountPaise,
    method: clean.method,
    paidOn: clean.paidOn,
    reference: clean.reference,
    notes: clean.notes,
    status: 'recorded',
    voidReason: '',
    voidedAt: '',
    createdAt: now
  };

  return {
    client: {
      ...client,
      isBlocked: false,
      blockedAt: '',
      blockReason: '',
      pendingObligationsCount: 0,
      pendingBalancePaise: 0,
      updatedAt: now
    },
    transaction
  };
}

export async function unblockClient(
  db: D1Database,
  rawId: string,
  input: UnblockClientInput
): Promise<UnblockClientResult> {
  const id = requireTrimmedId(rawId, 'client id');
  const existing = await getClient(db, id);
  if (!existing.isBlocked) {
    throw new AppError(409, 'CONFLICT', 'client is not blocked');
  }
  const openObligations = await getOpenObligationsForClient(db, id);
  if (input.payment !== undefined) {
    return unblockWithPayment(db, existing, openObligations, input.payment);
  }
  return unblockWithoutPayment(db, existing, openObligations);
}

export async function extendClient(
  db: D1Database,
  rawId: string,
  input: ExtendClientInput
): Promise<ExtendClientResult> {
  const id = requireTrimmedId(rawId, 'client id');
  const newDueDate = input.newDueDate.trim();
  parseISODate(newDueDate, 'newDueDate');
  const reason = validateMaxRunes('reason', (input.reason ?? '').trim(), MAX_TEXT_LEN);

  const existing = await getClient(db, id);
  if (!existing.isBlocked) {
    throw new AppError(409, 'CONFLICT', 'client is not blocked');
  }

  const openObligations = await getOpenObligationsForClient(db, id);
  if (openObligations.length > MAX_BATCH_OBLIGATIONS) {
    throw new AppError(409, 'CONFLICT', 'too many pending obligations to extend in one batch');
  }

  const latestDueDate = openObligations.reduce(
    (max, ob) => (ob.due_date > max ? ob.due_date : max),
    ''
  );
  if (latestDueDate !== '' && newDueDate <= latestDueDate) {
    throw new AppError(
      409,
      'CONFLICT',
      `newDueDate must be later than the latest current due date (${latestDueDate})`
    );
  }

  const now = utcNowRFC3339();
  const extensions: Extension[] = [];
  const statements: D1PreparedStatement[] = [];

  for (const ob of openObligations) {
    const extId = generateHexId();
    extensions.push({
      id: extId,
      obligationId: ob.id,
      previousDueDate: ob.due_date,
      newDueDate,
      reason,
      createdAt: now
    });
    statements.push(
      db
        .prepare(
          `INSERT INTO extensions (id, obligation_id, previous_due_date, new_due_date, reason, created_at)
           SELECT ?, ?, ?, ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM clients WHERE id = ? AND is_blocked = 1)`
        )
        .bind(extId, ob.id, ob.due_date, newDueDate, reason, now, id),
      db
        .prepare(
          `UPDATE payment_obligations
           SET due_date = ?, updated_at = ?
           WHERE id = ?
             AND status IN ('pending', 'partial')
             AND due_date = ?
             AND EXISTS (SELECT 1 FROM clients WHERE id = ? AND is_blocked = 1)`
        )
        .bind(newDueDate, now, ob.id, ob.due_date, id)
    );
  }

  // Assigning is_blocked = -1 deliberately violates CHECK (is_blocked IN (0, 1))
  // so D1 aborts and rolls back the entire db.batch() if blocked state or open count drifted.
  statements.push(
    db
      .prepare(
        `UPDATE clients
         SET is_blocked = CASE
               WHEN is_blocked = 0 THEN -1
               WHEN (SELECT COUNT(*) FROM payment_obligations WHERE client_id = ? AND status IN ('pending', 'partial')) != ? THEN -1
               ELSE 0
             END,
             blocked_at = '',
             block_reason = '',
             updated_at = ?
         WHERE id = ?`
      )
      .bind(id, openObligations.length, now, id)
  );

  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (err) {
    mapClientBatchError(err, 'client cannot be extended due to a concurrent state change');
  }
  if (Number(results[results.length - 1]?.meta?.changes ?? 0) === 0) {
    throw new AppError(409, 'CONFLICT', 'client cannot be extended due to a concurrent state change');
  }

  return {
    client: {
      ...existing,
      isBlocked: false,
      blockedAt: '',
      blockReason: '',
      updatedAt: now
    },
    extensions
  };
}
