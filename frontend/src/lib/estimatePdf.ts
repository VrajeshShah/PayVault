import type { BusinessProfile, Estimate } from './api';
import { formatDate, formatINR, formatPeriod } from './format';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function openPrintableEstimate(estimate: Estimate, business: BusinessProfile | null): boolean {
  const win = window.open('', '_blank', 'width=840,height=920');
  if (!win) {
    return false;
  }

  const businessName = escapeHtml(business?.businessName || 'PayVault');
  const term = escapeHtml(formatPeriod(estimate.billingTerm, estimate.customDays));
  const payeeLine = business?.payeeName
    ? `<p class="muted">${escapeHtml(business.payeeName)}${business.upiId ? ` · UPI: ${escapeHtml(business.upiId)}` : ''}</p>`
    : '';
  const rowsHtml = estimate.items
    .map(
      (item) => `
        <tr>
          <td><div class="svc">${escapeHtml(item.serviceName)}</div></td>
          <td class="num">${escapeHtml(formatINR(item.amountPaise))}</td>
        </tr>`
    )
    .join('');

  const notesHtml = estimate.notes
    ? `<div class="section"><div class="label">Notes</div><p>${escapeHtml(estimate.notes).replaceAll('\n', '<br />')}</p></div>`
    : '';

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Estimate-${escapeHtml(estimate.estimateNumber)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif; color: #111318; margin: 0; padding: 44px; background: #fff; font-size: 14px; line-height: 1.5; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #d8dce5; padding-bottom: 20px; margin-bottom: 24px; }
    h1 { margin: 0; font-size: 22px; font-weight: 600; letter-spacing: -0.02em; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; border: 1px solid #d8dce5; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #5352ed; font-weight: 600; }
    .muted { color: #586070; margin: 4px 0 0; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 28px; }
    .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #586070; margin-bottom: 4px; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #586070; border-bottom: 1px solid #d8dce5; padding: 10px 8px; }
    td { padding: 12px 8px; border-bottom: 1px solid #ebeef5; vertical-align: top; }
    .svc { font-weight: 500; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .total-row td { border-bottom: none; border-top: 2px solid #111318; font-size: 16px; font-weight: 600; padding-top: 14px; }
    .section { margin-top: 28px; padding-top: 16px; border-top: 1px solid #ebeef5; }
    .footer { margin-top: 40px; padding-top: 14px; border-top: 1px solid #ebeef5; font-size: 12px; color: #737b8a; display: flex; justify-content: space-between; }
    .actions { margin-top: 24px; text-align: right; }
    button { background: #5352ed; color: #fff; border: none; padding: 9px 18px; border-radius: 6px; font-size: 13px; font-weight: 500; cursor: pointer; }
    @media print { body { padding: 24px; } .actions { display: none; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>${businessName}</h1>
      ${payeeLine}
    </div>
    <div style="text-align:right">
      <div class="badge">Estimate · ${term}</div>
      <p class="muted" style="margin-top:8px;font-variant-numeric:tabular-nums">${escapeHtml(estimate.estimateNumber)}</p>
    </div>
  </div>
  <div class="meta">
    <div>
      <div class="label">Prepared for</div>
      <div><strong>${escapeHtml(estimate.clientName)}</strong></div>
      ${estimate.clientPhone ? `<div class="muted">${escapeHtml(estimate.clientPhone)}</div>` : ''}
    </div>
    <div style="text-align:right">
      <div class="label">Package</div>
      <div><strong>${escapeHtml(estimate.title)}</strong></div>
      <div class="muted">Term: ${term}${estimate.dueDate ? ` · Valid until ${escapeHtml(formatDate(estimate.dueDate))}` : ''}</div>
    </div>
  </div>
  <table>
    <thead>
      <tr><th>Included Service</th><th class="num">Amount (INR)</th></tr>
    </thead>
    <tbody>
      ${rowsHtml}
      <tr class="total-row">
        <td>Package Total (${term})</td>
        <td class="num">${escapeHtml(formatINR(estimate.totalPaise))}</td>
      </tr>
    </tbody>
  </table>
  ${notesHtml}
  <div class="footer">
    <span>Thank you for your business.</span>
    <span>Generated with PayVault</span>
  </div>
  <div class="actions">
    <button id="pv-print-btn" type="button">Download / Save as PDF</button>
  </div>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  win.document.getElementById('pv-print-btn')?.addEventListener('click', () => win.print());
  win.opener = null;
  return true;
}
