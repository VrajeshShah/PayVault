import type { BillingInterval } from '../../shared/types';
import { AppError } from '../middleware/errors';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const MAX_SCHEDULE_OCCURRENCES = 24;
export const DEFAULT_DUE_SOON_DAYS = 7;

export interface ParsedDate {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

export function parseISODate(raw: string, fieldName: string): ParsedDate {
  const value = raw.trim();
  const match = DATE_RE.exec(value);
  if (!match) {
    throw new AppError(400, 'INVALID_INPUT', `invalid input: ${fieldName} must use YYYY-MM-DD format`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new AppError(400, 'INVALID_INPUT', `invalid input: ${fieldName} is not a valid calendar date`);
  }
  return { year, month, day };
}

export function formatISODate(date: ParsedDate): string {
  const y = String(date.year).padStart(4, '0');
  const m = String(date.month).padStart(2, '0');
  const d = String(date.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayISODate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function addDaysISO(dateStr: string, days: number): string {
  const parsed = parseISODate(dateStr, 'date');
  const utc = Date.UTC(parsed.year, parsed.month - 1, parsed.day + days);
  return new Date(utc).toISOString().slice(0, 10);
}

export function diffDaysISO(laterISO: string, earlierISO: string): number {
  const a = parseISODate(laterISO, 'later date');
  const b = parseISODate(earlierISO, 'earlier date');
  const ms = Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day);
  return Math.round(ms / 86_400_000);
}

function addMonthsAnchored(anchor: ParsedDate, monthsToAdd: number): ParsedDate {
  const totalMonths = (anchor.year * 12 + (anchor.month - 1)) + monthsToAdd;
  const year = Math.floor(totalMonths / 12);
  const month = (totalMonths % 12) + 1;
  const day = Math.min(anchor.day, daysInMonth(year, month));
  return { year, month, day };
}

function nextOccurrence(
  anchor: ParsedDate,
  index: number,
  interval: BillingInterval,
  intervalDays: number | null
): string {
  if (interval === 'weekly') {
    return addDaysISO(formatISODate(anchor), index * 7);
  }
  if (interval === 'monthly') {
    return formatISODate(addMonthsAnchored(anchor, index));
  }
  if (interval === 'quarterly') {
    return formatISODate(addMonthsAnchored(anchor, index * 3));
  }
  if (interval === 'every_4_months') {
    return formatISODate(addMonthsAnchored(anchor, index * 4));
  }
  if (interval === 'yearly') {
    return formatISODate(addMonthsAnchored(anchor, index * 12));
  }
  const stepDays = intervalDays ?? 30;
  return addDaysISO(formatISODate(anchor), index * stepDays);
}

export interface ScheduleInput {
  startDate: string;
  endDate?: string;
  billingInterval: BillingInterval;
  intervalDays?: number | null;
  count?: number;
}

export function validateCustomIntervalDays(days: number | null | undefined): void {
  if (typeof days !== 'number' || !Number.isInteger(days) || days <= 0 || days > 3650) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid input: intervalDays must be an integer between 1 and 3650');
  }
}

export function validateEndDate(endDate: string, startISO: string): void {
  if (endDate === '') {
    return;
  }
  parseISODate(endDate, 'endDate');
  if (endDate < startISO) {
    throw new AppError(409, 'CONFLICT', 'endDate cannot be earlier than startDate');
  }
}

export function computeScheduleDates(input: ScheduleInput): string[] {
  const anchor = parseISODate(input.startDate, 'startDate');
  const startISO = formatISODate(anchor);
  const endDate = input.endDate?.trim() ?? '';
  validateEndDate(endDate, startISO);

  if (input.billingInterval === 'one_time') {
    return [startISO];
  }
  if (input.billingInterval === 'custom') {
    validateCustomIntervalDays(input.intervalDays);
  }

  const maxCount = Math.min(Math.max(Math.trunc(input.count ?? 1), 1), MAX_SCHEDULE_OCCURRENCES);
  const dates: string[] = [];
  for (let i = 0; i < maxCount; i++) {
    const candidate = nextOccurrence(anchor, i, input.billingInterval, input.intervalDays ?? null);
    if (candidate > '2100-12-31' || (endDate !== '' && candidate > endDate)) {
      break;
    }
    dates.push(candidate);
  }
  return dates;
}
