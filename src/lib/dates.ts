import { AppError } from '../middleware/errors';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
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
