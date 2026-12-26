import type { PaymentMethod, PeriodType, UnblockPaymentMethod } from './api';

export const MAX_AMOUNT_PAISE = 999_999_999_999;

export const PERIOD_TYPE_LABELS: Record<PeriodType, string> = {
  one_time: 'One-time',
  '1_month': '1 month',
  '3_months': '3 months',
  '6_months': '6 months',
  '1_year': '1 year',
  custom_days: 'Custom days'
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  upi: 'UPI',
  card: 'Card',
  other: 'Other'
};

export const UNBLOCK_PAYMENT_METHODS: ReadonlyArray<UnblockPaymentMethod> = [
  'upi',
  'cash',
  'bank_transfer',
  'other'
];

const UNBLOCK_REF_INVISIBLE_OR_CTRL_RE = /[\u0000-\u001f\u007f-\u009f\p{Cf}\u2800\u3164\u115f\u1160\uffa0]/u;
const HAS_VISIBLE_ALNUM_RE = /[\p{L}\p{N}]/u;

export function validateUnblockReference(method: UnblockPaymentMethod, raw: string): {
  value: string;
  error: string;
} {
  if (UNBLOCK_REF_INVISIBLE_OR_CTRL_RE.test(raw)) {
    return {
      value: '',
      error: 'Reference number contains unsupported control or invisible characters.'
    };
  }
  const trimmed = raw.trim();
  if (method === 'cash') {
    return trimmed === ''
      ? { value: '', error: '' }
      : { value: '', error: 'Reference number must be empty for Cash payments.' };
  }
  if (trimmed === '' || !HAS_VISIBLE_ALNUM_RE.test(trimmed)) {
    return {
      value: '',
      error: `Reference number is required for ${PAYMENT_METHOD_LABELS[method]} payments.`
    };
  }
  return { value: trimmed, error: '' };
}

export function formatPeriod(periodType: PeriodType, customDays: number | null, periodLabel = ''): string {
  const base =
    periodType === 'custom_days' && customDays
      ? `Custom (${customDays} days)`
      : PERIOD_TYPE_LABELS[periodType] ?? periodType;
  const label = periodLabel.trim();
  return label ? `${base} · ${label}` : base;
}

export function formatINR(paise: number): string {
  const negative = paise < 0;
  const absPaise = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(absPaise / 100);
  const frac = String(absPaise % 100).padStart(2, '0');
  const formatted = rupees.toLocaleString('en-IN');
  return `${negative ? '-' : ''}₹${formatted}.${frac}`;
}

export function paiseToInputString(paise: number): string {
  const absPaise = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(absPaise / 100);
  const frac = String(absPaise % 100).padStart(2, '0');
  return `${rupees}.${frac}`;
}

export function parseRupeesToPaise(input: string): number | null {
  const trimmed = input.trim().replaceAll(',', '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) {
    return null;
  }
  const [whole, frac = ''] = trimmed.split('.');
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(paise) || paise <= 0 || paise > MAX_AMOUNT_PAISE) {
    return null;
  }
  return paise;
}

export function parseOptionalRupeesToPaise(input: string): number | null {
  const trimmed = input.trim().replaceAll(',', '');
  if (trimmed === '' || trimmed === '0' || trimmed === '0.0' || trimmed === '0.00') {
    return 0;
  }
  return parseRupeesToPaise(trimmed);
}

export function todayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDate(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return iso || '—';
  }
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  });
}
