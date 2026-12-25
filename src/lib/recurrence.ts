import type { BillingInterval } from '../../shared/types';
import { AppError } from '../middleware/errors';
import {
  addDaysISO,
  daysInMonth,
  DEFAULT_DUE_SOON_DAYS,
  diffDaysISO,
  isLeapYear,
  parseISODate,
  todayISODate,
  type ParsedDate
} from './dates';

export {
  addDaysISO,
  daysInMonth,
  DEFAULT_DUE_SOON_DAYS,
  diffDaysISO,
  isLeapYear,
  parseISODate,
  todayISODate,
  type ParsedDate
};

export const MAX_SCHEDULE_OCCURRENCES = 24;

export function formatISODate(date: ParsedDate): string {
  const y = String(date.year).padStart(4, '0');
  const m = String(date.month).padStart(2, '0');
  const d = String(date.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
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
