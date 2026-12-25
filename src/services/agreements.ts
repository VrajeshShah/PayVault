import type {
  Agreement,
  AgreementInput,
  AgreementPage,
  AgreementStatus,
  BillingInterval
} from '../../shared/types';
import { generateHexId, normalizePagination, utcNowRFC3339 } from '../lib/db';
import { computeScheduleDates, parseISODate, validateCustomIntervalDays, validateEndDate } from '../lib/recurrence';
import { MAX_NAME_LEN, MAX_TEXT_LEN, requireTrimmedId, validateMaxRunes } from '../lib/validation';
import { AppError } from '../middleware/errors';

const VALID_INTERVALS = new Set<string>([
  'one_time',
  'weekly',
  'monthly',
  'quarterly',
  'every_4_months',
  'yearly',
  'custom'
]);

interface AgreementRow {
  id: string;
  client_id: string;
  client_name: string;
  service_id: string | null;
  service_name: string | null;
  title: string;
  amount_paise: number;
  billing_interval: string;
  interval_days: number | null;
  start_date: string;
  end_date: string;
  status: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

const AGREEMENT_SELECT_ALL =
  'SELECT a.id, a.client_id, c.name AS client_name, a.service_id, s.name AS service_name, a.title, a.amount_paise, a.billing_interval, a.interval_days, a.start_date, a.end_date, a.status, a.notes, a.created_at, a.updated_at FROM agreements a JOIN clients c ON c.id = a.client_id LEFT JOIN services s ON s.id = a.service_id ORDER BY a.start_date DESC, a.id LIMIT ? OFFSET ?';

const AGREEMENT_COUNT_ALL = 'SELECT COUNT(*) AS total FROM agreements';

const AGREEMENT_SELECT_BY_CLIENT =
  'SELECT a.id, a.client_id, c.name AS client_name, a.service_id, s.name AS service_name, a.title, a.amount_paise, a.billing_interval, a.interval_days, a.start_date, a.end_date, a.status, a.notes, a.created_at, a.updated_at FROM agreements a JOIN clients c ON c.id = a.client_id LEFT JOIN services s ON s.id = a.service_id WHERE a.client_id = ? ORDER BY a.start_date DESC, a.id LIMIT ? OFFSET ?';

const AGREEMENT_COUNT_BY_CLIENT = 'SELECT COUNT(*) AS total FROM agreements WHERE client_id = ?';

function mapAgreementRow(row: AgreementRow): Agreement {
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    serviceId: row.service_id ?? null,
    serviceName: row.service_name ?? '',
    title: row.title,
    amountPaise: Number(row.amount_paise),
    billingInterval: row.billing_interval as BillingInterval,
    intervalDays: row.interval_days === null ? null : Number(row.interval_days),
    startDate: row.start_date,
    endDate: row.end_date,
    status: row.status as AgreementStatus,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

const MAX_AMOUNT_PAISE = 999_999_999_999;

export function validatePositivePaise(value: number, fieldName: string): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_AMOUNT_PAISE) {
    throw new AppError(400, 'INVALID_INPUT', `invalid input: ${fieldName} must be a positive integer in paise`);
  }
  return value;
}

export async function assertClientAndService(
  db: D1Database,
  clientId: string,
  serviceId: string | null
): Promise<{ clientName: string; serviceName: string }> {
  const client = await db
    .prepare('SELECT id, name FROM clients WHERE id = ?')
    .bind(clientId)
    .first<{ id: string; name: string }>();
  if (!client) {
    throw new AppError(404, 'NOT_FOUND', 'client not found');
  }
  if (!serviceId) {
    return { clientName: client.name, serviceName: '' };
  }
  const service = await db
    .prepare('SELECT id, client_id, name FROM services WHERE id = ?')
    .bind(serviceId)
    .first<{ id: string; client_id: string; name: string }>();
  if (!service) {
    throw new AppError(404, 'NOT_FOUND', 'service not found');
  }
  if (service.client_id !== clientId) {
    throw new AppError(409, 'CONFLICT', 'service does not belong to client');
  }
  return { clientName: client.name, serviceName: service.name };
}

function resolveAgreementIntervalDays(billingInterval: BillingInterval, raw: number | null | undefined): number | null {
  const value = raw ?? null;
  if (billingInterval !== 'custom' && value !== null) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: intervalDays is only valid for custom billing interval');
  }
  return billingInterval === 'custom' ? value : null;
}

function validateAgreementInput(input: AgreementInput): {
  clientId: string;
  serviceId: string | null;
  title: string;
  amountPaise: number;
  billingInterval: BillingInterval;
  intervalDays: number | null;
  startDate: string;
  endDate: string;
  notes: string;
  scheduleDates: string[];
} {
  const clientId = requireTrimmedId(input.clientId, 'client id');
  const rawServiceId = input.serviceId?.trim() ?? '';
  const serviceId = rawServiceId === '' ? null : requireTrimmedId(rawServiceId, 'service id');
  const title = validateMaxRunes('title', input.title.trim(), MAX_NAME_LEN);
  if (!title) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: agreement title is required');
  }
  const amountPaise = validatePositivePaise(input.amountPaise, 'amountPaise');
  if (!VALID_INTERVALS.has(input.billingInterval)) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: unsupported billing interval');
  }
  const startDate = input.startDate.trim();
  parseISODate(startDate, 'startDate');
  const endDate = input.endDate?.trim() ?? '';
  validateEndDate(endDate, startDate);
  const notes = validateMaxRunes('notes', (input.notes ?? '').trim(), MAX_TEXT_LEN);
  const intervalDays = resolveAgreementIntervalDays(input.billingInterval, input.intervalDays);
  if (input.billingInterval === 'custom') {
    validateCustomIntervalDays(intervalDays);
  }
  const generateCount = input.generateCount ?? 1;
  const scheduleDates =
    generateCount > 0
      ? computeScheduleDates({
          startDate,
          endDate,
          billingInterval: input.billingInterval,
          intervalDays,
          count: generateCount
        })
      : [];

  return { clientId, serviceId, title, amountPaise, billingInterval: input.billingInterval, intervalDays, startDate, endDate, notes, scheduleDates };
}

export async function createAgreement(
  db: D1Database,
  input: AgreementInput
): Promise<{ agreement: Agreement; generatedObligations: number }> {
  const clean = validateAgreementInput(input);
  const { clientName, serviceName } = await assertClientAndService(db, clean.clientId, clean.serviceId);

  const agreementId = generateHexId();
  const now = utcNowRFC3339();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        'INSERT INTO agreements (id, client_id, service_id, title, amount_paise, billing_interval, interval_days, start_date, end_date, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        agreementId,
        clean.clientId,
        clean.serviceId,
        clean.title,
        clean.amountPaise,
        clean.billingInterval,
        clean.intervalDays,
        clean.startDate,
        clean.endDate,
        'active',
        clean.notes,
        now,
        now
      )
  ];

  for (const dueDate of clean.scheduleDates) {
    statements.push(
      db
        .prepare(
          'INSERT INTO payment_obligations (id, client_id, service_id, agreement_id, title, amount_paise, original_due_date, due_date, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(
          generateHexId(),
          clean.clientId,
          clean.serviceId,
          agreementId,
          clean.title,
          clean.amountPaise,
          dueDate,
          dueDate,
          'pending',
          clean.notes,
          now,
          now
        )
    );
  }

  await db.batch(statements);

  return {
    agreement: {
      id: agreementId,
      clientId: clean.clientId,
      clientName,
      serviceId: clean.serviceId,
      serviceName,
      title: clean.title,
      amountPaise: clean.amountPaise,
      billingInterval: clean.billingInterval,
      intervalDays: clean.intervalDays,
      startDate: clean.startDate,
      endDate: clean.endDate,
      status: 'active',
      notes: clean.notes,
      createdAt: now,
      updatedAt: now
    },
    generatedObligations: clean.scheduleDates.length
  };
}

export async function listAgreements(
  db: D1Database,
  clientIdRaw: string,
  limitRaw: number,
  offsetRaw: number
): Promise<AgreementPage> {
  const { limit, offset } = normalizePagination(limitRaw, offsetRaw);
  const clientId = clientIdRaw.trim() === '' ? '' : requireTrimmedId(clientIdRaw, 'client id');

  if (clientId !== '') {
    const countRow = await db.prepare(AGREEMENT_COUNT_BY_CLIENT).bind(clientId).first<{ total: number }>();
    const total = Number(countRow?.total ?? 0);
    if (total === 0) {
      return { items: [], total: 0, limit, offset };
    }
    const { results } = await db
      .prepare(AGREEMENT_SELECT_BY_CLIENT)
      .bind(clientId, limit, offset)
      .all<AgreementRow>();
    return { items: results.map(mapAgreementRow), total, limit, offset };
  }

  const countRow = await db.prepare(AGREEMENT_COUNT_ALL).first<{ total: number }>();
  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { items: [], total: 0, limit, offset };
  }
  const { results } = await db.prepare(AGREEMENT_SELECT_ALL).bind(limit, offset).all<AgreementRow>();
  return { items: results.map(mapAgreementRow), total, limit, offset };
}
