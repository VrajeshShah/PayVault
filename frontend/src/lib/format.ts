import type { BillingInterval, PaymentMethod } from '../../../shared/types';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

export function formatINR(paise: number): string {
  return inrFormatter.format(paise / 100);
}

/**
 * Parses a decimal rupee input (e.g. "1500", "1500.5", "1,500.50") into integer paise.
 * Returns null if invalid, non-positive, or has more than 2 decimal places.
 */
export function parseRupeesToPaise(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const rupees = Number(match[1]);
  const frac = (match[2] ?? '').padEnd(2, '0');
  const paise = rupees * 100 + Number(frac);
  if (!Number.isSafeInteger(paise) || paise <= 0) return null;
  return paise;
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  upi: 'UPI',
  card: 'Card',
  other: 'Other'
};

export const BILLING_INTERVAL_LABELS: Record<BillingInterval, string> = {
  one_time: 'One-time',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Every 3 months',
  every_4_months: 'Every 4 months',
  yearly: 'Yearly',
  custom: 'Custom days'
};
