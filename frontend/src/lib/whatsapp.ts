import type { BusinessProfile, Estimate, Obligation } from './api';
import { formatDate, formatINR, formatPeriod } from './format';

const SIGNATURE_LINE = '_Sent with PayVault_';

export function buildEstimateWhatsAppMessage(estimate: Estimate, business: BusinessProfile | null): string {
  const header = business?.businessName ? `*${business.businessName}* — Estimate` : '*Estimate*';
  const term = formatPeriod(estimate.billingTerm, estimate.customDays);
  const lines: string[] = [
    `${header} · ${estimate.estimateNumber}`,
    `${estimate.title} (${term})`,
    ''
  ];

  lines.push('*Included services*');
  for (const item of estimate.items) {
    lines.push(`• ${item.serviceName}: ${formatINR(item.amountPaise)}`);
  }

  lines.push('');
  lines.push(`*Package total: ${formatINR(estimate.totalPaise)}*`);
  if (estimate.dueDate) {
    lines.push(`Valid until: ${formatDate(estimate.dueDate)}`);
  }
  if (estimate.notes) {
    lines.push('');
    lines.push(estimate.notes);
  }
  lines.push('');
  lines.push('Please reply to approve so we can proceed. The PDF estimate is attached.');
  lines.push('');
  lines.push(SIGNATURE_LINE);
  return lines.join('\n');
}

function sanitizeTableLabel(text: string): string {
  return text.replaceAll('`', "'").replace(/[\r\n]+/g, ' ');
}

function truncateLabel(text: string, maxLen: number): string {
  const safe = sanitizeTableLabel(text);
  return safe.length > maxLen ? `${safe.slice(0, maxLen - 1)}…` : safe;
}

function formatBreakdownTable(rows: ReadonlyArray<{ label: string; amount: string }>): string[] {
  const maxNameLen = Math.min(18, Math.max(7, ...rows.map((r) => r.label.length)));
  const maxAmtLen = Math.max(6, ...rows.map((r) => r.amount.length));
  const width = maxNameLen + 2 + maxAmtLen;
  const divider = '─'.repeat(width);
  const lines = [
    '```',
    `${'Service'.padEnd(maxNameLen)}  ${'Amount'.padStart(maxAmtLen)}`,
    divider
  ];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (i === rows.length - 1) {
      lines.push(divider);
    }
    lines.push(`${truncateLabel(row.label, maxNameLen).padEnd(maxNameLen)}  ${row.amount.padStart(maxAmtLen)}`);
  }
  lines.push('```');
  return lines;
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
    lines.push('');
  }

  if (obligation.breakdown.length > 0) {
    const tableRows = obligation.breakdown.map((item) => ({
      label: item.serviceName,
      amount: formatINR(item.amountPaise)
    }));
    if (obligation.paidPaise > 0) {
      tableRows.push({ label: 'Paid', amount: `-${formatINR(obligation.paidPaise)}` });
    }
    tableRows.push({ label: 'Total due', amount: formatINR(obligation.outstandingPaise) });
    lines.push(...formatBreakdownTable(tableRows));
    lines.push('');
  } else {
    lines.push(`*Total due: ${formatINR(obligation.outstandingPaise)}*`);
    if (obligation.paidPaise > 0) {
      lines.push(`Total: ${formatINR(obligation.amountPaise)} · Paid: ${formatINR(obligation.paidPaise)}`);
    }
  }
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
    if (business.qrImageDataUrl) {
      lines.push('_(Please scan the QR code to pay)_');
    }
  }
  lines.push('');
  lines.push('Thank you!');
  lines.push('');
  lines.push(SIGNATURE_LINE);
  return lines.join('\n');
}

export function buildWhatsAppUrl(phone: string, message: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  const encoded = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
