import { toWhatsAppDigits } from '../../../shared/phone';
import type { BusinessProfile, Estimate, Obligation } from './api';
import { formatDate, formatINR, formatPeriod } from './format';
import { buildPaymentTableRows } from './shareCard';

const SIGNATURE_LINE = '_Sent with PayVault_';

function formatBreakdownTable(obligation: Obligation): string {
  const rows = buildPaymentTableRows(obligation);
  const labelHeader = 'Service';
  const amountHeader = 'Amount';
  const maxLabel = Math.max(labelHeader.length, ...rows.map((r) => r.label.length));
  const maxAmount = Math.max(amountHeader.length, ...rows.map((r) => r.amount.length));
  const formatLine = (label: string, amount: string): string =>
    `${label.padEnd(maxLabel)}  ${amount.padStart(maxAmount)}`;
  const divider = '-'.repeat(maxLabel + 2 + maxAmount);

  const tableLines = [formatLine(labelHeader, amountHeader), divider];
  for (const row of rows) {
    if (row.tone === 'total') {
      tableLines.push(divider);
    }
    tableLines.push(formatLine(row.label, row.amount));
  }
  return ['```', ...tableLines, '```'].join('\n');
}

export function buildEstimateWhatsAppMessage(estimate: Estimate, business: BusinessProfile | null): string {
  const header = business?.businessName ? `*${business.businessName}* — Estimate` : '*Estimate*';
  const term = formatPeriod(estimate.billingTerm, estimate.customDays);
  const lines: string[] = [
    `${header} · ${estimate.estimateNumber}`,
    `${estimate.title} (${term})`,
    `*Package total: ${formatINR(estimate.totalPaise)}*`
  ];
  if (estimate.dueDate) {
    lines.push(`Valid until: ${formatDate(estimate.dueDate)}`);
  }
  lines.push('');
  lines.push('Please reply to approve. Estimate PDF / card is attached.');
  lines.push('');
  lines.push(SIGNATURE_LINE);
  return lines.join('\n');
}

export function buildPaymentReminderMessage(
  obligation: Obligation,
  business: BusinessProfile | null
): string {
  const lines: string[] = ['*Payment Reminder*'];
  if (business?.businessName) {
    lines.push(`From ${business.businessName}`);
  }
  lines.push('');

  if (obligation.periodTags.length > 0) {
    lines.push(`Period: ${obligation.periodTags.join(', ')}`);
  }
  lines.push(formatBreakdownTable(obligation));
  lines.push(`*Total due: ${formatINR(obligation.outstandingPaise)}*`);
  lines.push(`Due date: ${formatDate(obligation.dueDate)}`);
  if (obligation.overdueDays > 0) {
    lines.push(`Overdue by ${obligation.overdueDays} day${obligation.overdueDays === 1 ? '' : 's'}`);
  }
  if (business?.upiId) {
    lines.push('');
    lines.push(`*Pay via UPI*: ${business.upiId}`);
    if (business.payeeName) {
      lines.push(`Name: ${business.payeeName}`);
    }
  }
  lines.push('');
  lines.push(business?.qrImageDataUrl ? '_(Payment card & QR attached)_' : '_(Payment card attached)_');
  lines.push('Thank you!');
  lines.push('');
  lines.push(SIGNATURE_LINE);
  return lines.join('\n');
}

export function buildWhatsAppUrl(phone: string, message: string): string {
  const digits = toWhatsAppDigits(phone);
  const encoded = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
