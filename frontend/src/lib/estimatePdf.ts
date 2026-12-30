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

const PDF_PAGE_WIDTH = 595;
const PDF_PAGE_HEIGHT = 842;
const PDF_MARGIN = 48;
const PDF_USABLE_WIDTH = PDF_PAGE_WIDTH - PDF_MARGIN * 2;
const PDF_BOTTOM_MARGIN = 68;

function sanitizePdfText(raw: string): string {
  const normalized = raw
    .replaceAll('\u20B9', 'Rs. ')
    .replaceAll('\u00B7', '-')
    .replaceAll('\u2014', '-')
    .replaceAll('\u2013', '-')
    .replaceAll('\u2026', '...')
    .replaceAll('\u2018', "'")
    .replaceAll('\u2019', "'")
    .replaceAll('\u201C', '"')
    .replaceAll('\u201D', '"')
    .replace(/[\r\t]+/g, ' ');
  let clean = '';
  for (const ch of normalized) {
    const code = ch.charCodeAt(0);
    if (ch === '\n' || (code >= 0x20 && code <= 0x7e)) {
      clean += ch;
    } else {
      clean += '?';
    }
  }
  return clean;
}

function pdfEscape(text: string): string {
  return text.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

function wrapPdfLines(raw: string, maxChars: number): string[] {
  const lines: string[] = [];
  for (const para of sanitizePdfText(raw).split('\n')) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (next.length <= maxChars) {
        current = next;
      } else {
        if (current) lines.push(current);
        current = word.length > maxChars ? word.slice(0, maxChars) : word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function approxTextWidth(text: string, size: number, bold: boolean): number {
  const factor = bold ? 0.56 : 0.52;
  return text.length * size * factor;
}

interface PdfPageBuilder {
  pages: string[];
  cmds: string[];
  y: number;
}

function pushPdfText(
  pb: PdfPageBuilder,
  text: string,
  x: number,
  y: number,
  size: number,
  bold = false
): void {
  const font = bold ? 'F2' : 'F1';
  pb.cmds.push(`BT /${font} ${size} Tf 1 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)} Tm (${pdfEscape(text)}) Tj ET`);
}

function pushPdfRightText(
  pb: PdfPageBuilder,
  text: string,
  rightX: number,
  y: number,
  size: number,
  bold = false
): void {
  const width = approxTextWidth(text, size, bold);
  pushPdfText(pb, text, Math.max(PDF_MARGIN, rightX - width), y, size, bold);
}

function pushPdfLine(pb: PdfPageBuilder, y: number, width = 0.75, gray = 0.82): void {
  pb.cmds.push(
    `${gray.toFixed(2)} G ${width.toFixed(2)} w ${PDF_MARGIN} ${y.toFixed(1)} m ${PDF_PAGE_WIDTH - PDF_MARGIN} ${y.toFixed(1)} l S 0 G`
  );
}

function startNextPage(pb: PdfPageBuilder): void {
  pb.pages.push(pb.cmds.join('\n'));
  pb.cmds = [];
  pb.y = PDF_PAGE_HEIGHT - PDF_MARGIN;
}

function ensureSpace(pb: PdfPageBuilder, needed: number): void {
  if (pb.y - needed < PDF_BOTTOM_MARGIN) {
    startNextPage(pb);
  }
}

function buildPdfBytes(pageStreams: string[]): Uint8Array {
  const encoder = new TextEncoder();
  const objects: string[] = [];
  const pageObjIds: number[] = [];
  const contentObjIds: number[] = [];

  const nextId = (idx: number) => idx + 1;
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push('');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  for (const stream of pageStreams) {
    const contentId = nextId(objects.length);
    contentObjIds.push(contentId);
    const streamLen = encoder.encode(stream).length;
    objects.push(`<< /Length ${streamLen} >>\nstream\n${stream}\nendstream`);

    const pageId = nextId(objects.length);
    pageObjIds.push(pageId);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_PAGE_WIDTH} ${PDF_PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`
    );
  }

  objects[1] = `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(encoder.encode(pdf).length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = encoder.encode(pdf).length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return encoder.encode(pdf);
}

export function buildEstimatePdfBlob(estimate: Estimate, business: BusinessProfile | null): Blob {
  const pb: PdfPageBuilder = { pages: [], cmds: [], y: PDF_PAGE_HEIGHT - PDF_MARGIN };
  const rightX = PDF_MARGIN + PDF_USABLE_WIDTH;
  const businessName = sanitizePdfText(business?.businessName || 'PayVault');
  const term = sanitizePdfText(formatPeriod(estimate.billingTerm, estimate.customDays));

  pushPdfText(pb, businessName, PDF_MARGIN, pb.y, 18, true);
  pushPdfRightText(pb, `ESTIMATE - ${term.toUpperCase()}`, rightX, pb.y + 2, 10, true);
  pb.y -= 18;

  const payeeParts = [business?.payeeName, business?.upiId ? `UPI: ${business.upiId}` : ''].filter(Boolean);
  if (payeeParts.length > 0) {
    pushPdfText(pb, sanitizePdfText(payeeParts.join(' - ')), PDF_MARGIN, pb.y, 10, false);
  }
  pushPdfRightText(pb, sanitizePdfText(estimate.estimateNumber), rightX, pb.y, 10, false);
  pb.y -= 18;
  pushPdfLine(pb, pb.y, 1, 0.78);
  pb.y -= 24;

  pushPdfText(pb, 'PREPARED FOR', PDF_MARGIN, pb.y, 8, true);
  pushPdfRightText(pb, 'PACKAGE', rightX, pb.y, 8, true);
  pb.y -= 15;
  pushPdfText(pb, sanitizePdfText(estimate.clientName), PDF_MARGIN, pb.y, 11, true);
  pushPdfRightText(pb, sanitizePdfText(estimate.title), rightX, pb.y, 11, true);
  pb.y -= 14;
  if (estimate.clientPhone) {
    pushPdfText(pb, sanitizePdfText(estimate.clientPhone), PDF_MARGIN, pb.y, 10, false);
  }
  const termLine = estimate.dueDate
    ? `Term: ${term} - Valid until ${sanitizePdfText(formatDate(estimate.dueDate))}`
    : `Term: ${term}`;
  pushPdfRightText(pb, termLine, rightX, pb.y, 10, false);
  pb.y -= 30;

  pushPdfText(pb, 'INCLUDED SERVICE', PDF_MARGIN, pb.y, 9, true);
  pushPdfRightText(pb, 'AMOUNT (INR)', rightX, pb.y, 9, true);
  pb.y -= 8;
  pushPdfLine(pb, pb.y, 1, 0.78);
  pb.y -= 18;

  for (const item of estimate.items) {
    const lines = wrapPdfLines(item.serviceName, 58);
    const rowH = Math.max(18, lines.length * 14 + 6);
    ensureSpace(pb, rowH + 24);
    const amountText = sanitizePdfText(formatINR(item.amountPaise));
    pushPdfRightText(pb, amountText, rightX, pb.y, 10, false);
    lines.forEach((line, idx) => {
      pushPdfText(pb, line, PDF_MARGIN, pb.y - idx * 14, 10, false);
    });
    pb.y -= rowH;
    pushPdfLine(pb, pb.y + 4, 0.5, 0.9);
  }

  ensureSpace(pb, 44);
  pushPdfLine(pb, pb.y, 1.5, 0.1);
  pb.y -= 18;
  pushPdfText(pb, `Package Total (${term})`, PDF_MARGIN, pb.y, 12, true);
  pushPdfRightText(pb, sanitizePdfText(formatINR(estimate.totalPaise)), rightX, pb.y, 12, true);
  pb.y -= 28;

  if (estimate.notes) {
    const noteLines = wrapPdfLines(estimate.notes, 84);
    ensureSpace(pb, 24 + noteLines.length * 14);
    pushPdfText(pb, 'NOTES', PDF_MARGIN, pb.y, 8, true);
    pb.y -= 14;
    for (const line of noteLines) {
      ensureSpace(pb, 16);
      pushPdfText(pb, line, PDF_MARGIN, pb.y, 10, false);
      pb.y -= 14;
    }
    pb.y -= 10;
  }

  pushPdfLine(pb, 50, 0.5, 0.88);
  pushPdfText(pb, 'Thank you for your business.', PDF_MARGIN, 34, 9, false);
  pushPdfRightText(pb, 'Generated with PayVault', rightX, 34, 9, false);
  pb.pages.push(pb.cmds.join('\n'));

  return new Blob([buildPdfBytes(pb.pages) as BlobPart], { type: 'application/pdf' });
}
