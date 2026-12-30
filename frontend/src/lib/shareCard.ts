import type { BusinessProfile, Estimate, Obligation } from './api';
import { formatDate, formatINR, formatPeriod } from './format';

export interface CardTableRow {
  label: string;
  amount: string;
  tone: 'normal' | 'muted' | 'total';
}

const CARD_THEME = {
  bg: '#ffffff',
  surface: '#f5f6fa',
  border: '#d8dce5',
  divider: '#ebeef5',
  ink: '#111318',
  muted: '#586070',
  subtle: '#737b8a',
  accent: '#5352ed',
  accentSoft: '#ededfd',
  danger: '#c92a2a',
  dangerSoft: '#fff0f0',
  dangerBorder: '#f5c2c2'
} as const;

const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif';
const CARD_WIDTH = 540;
const CARD_PAD = 32;
const INNER_WIDTH = CARD_WIDTH - CARD_PAD * 2;
const CARD_SCALE = 2;
const AMOUNT_COL_WIDTH = 128;
const LABEL_COL_WIDTH = INNER_WIDTH - AMOUNT_COL_WIDTH - 16;
const QR_SIZE = 112;
const LINE_HEIGHT = 19;

interface CardFont {
  weight: string;
  size: number;
}

function setFont(ctx: CanvasRenderingContext2D, font: CardFont): void {
  ctx.font = `${font.weight} ${font.size}px ${FONT_FAMILY}`;
}

function breakLongWord(word: string, maxWidth: number, measure: (s: string) => number): string[] {
  const parts: string[] = [];
  let chunk = '';
  for (const ch of word) {
    const next = chunk + ch;
    if (chunk && measure(next) > maxWidth) {
      parts.push(chunk);
      chunk = ch;
    } else {
      chunk = next;
    }
  }
  if (chunk) parts.push(chunk);
  return parts;
}

function wrapParagraph(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = '';
    }
    if (measure(word) > maxWidth) {
      const broken = breakLongWord(word, maxWidth, measure);
      lines.push(...broken.slice(0, -1));
      current = broken[broken.length - 1] ?? '';
    } else {
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  if (!text) return [''];
  const result: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    result.push(...wrapParagraph(para, maxWidth, measure));
  }
  return result.length > 0 ? result : [''];
}

export function buildPaymentTableRows(obligation: Obligation): CardTableRow[] {
  const rows: CardTableRow[] =
    obligation.breakdown.length > 0
      ? obligation.breakdown.map((item) => ({
          label: item.serviceName,
          amount: formatINR(item.amountPaise),
          tone: 'normal'
        }))
      : [
          {
            label: obligation.title || 'Payment due',
            amount: formatINR(obligation.amountPaise),
            tone: 'normal'
          }
        ];

  if (obligation.paidPaise > 0) {
    rows.push({
      label: 'Paid',
      amount: `-${formatINR(obligation.paidPaise)}`,
      tone: 'muted'
    });
  }
  rows.push({
    label: 'Total due',
    amount: formatINR(obligation.outstandingPaise),
    tone: 'total'
  });
  return rows;
}

export function buildEstimateTableRows(estimate: Estimate): CardTableRow[] {
  const term = formatPeriod(estimate.billingTerm, estimate.customDays);
  const rows: CardTableRow[] = estimate.items.map((item) => ({
    label: item.serviceName,
    amount: formatINR(item.amountPaise),
    tone: 'normal'
  }));
  rows.push({
    label: `Package total (${term})`,
    amount: formatINR(estimate.totalPaise),
    tone: 'total'
  });
  return rows;
}

export function copyBlobToClipboard(blobPromise: Promise<Blob>): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return Promise.resolve(false);
  }
  let writePromise: Promise<void>;
  try {
    const item = new ClipboardItem({ 'image/png': blobPromise });
    writePromise = navigator.clipboard.write([item]);
  } catch {
    return Promise.resolve(false);
  }
  return writePromise.then(
    () => true,
    () => false
  );
}

export function decodeBase64DataUrl(dataUrl: string, mime: string): Blob {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function loadImageSafe(dataUrl: string): Promise<HTMLImageElement | null> {
  if (!dataUrl || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export async function dataUrlToPngBlob(dataUrl: string): Promise<Blob> {
  if (dataUrl.startsWith('data:image/png;base64,')) {
    return decodeBase64DataUrl(dataUrl, 'image/png');
  }
  const img = await loadImageSafe(dataUrl);
  if (!img) throw new Error('Unable to load QR image');
  const maxDim = 2048;
  const rawW = img.naturalWidth || 512;
  const rawH = img.naturalHeight || 512;
  const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(rawW * scale));
  canvas.height = Math.max(1, Math.round(rawH * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.fillStyle = CARD_THEME.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvasToPngBlob(canvas);
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('PNG export failed'))),
      'image/png'
    );
  });
}

function createMeasureContext(): CanvasRenderingContext2D {
  const scratch = document.createElement('canvas');
  const ctx = scratch.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  return ctx;
}

function createCardCanvas(height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH * CARD_SCALE;
  canvas.height = Math.ceil(height) * CARD_SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.scale(CARD_SCALE, CARD_SCALE);
  ctx.fillStyle = CARD_THEME.bg;
  ctx.fillRect(0, 0, CARD_WIDTH, height);
  ctx.fillStyle = CARD_THEME.accent;
  ctx.fillRect(0, 0, CARD_WIDTH, 6);
  ctx.textBaseline = 'top';
  return { canvas, ctx };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawHLine(ctx: CanvasRenderingContext2D, y: number, color: string, width = 1): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(CARD_PAD, y);
  ctx.lineTo(CARD_WIDTH - CARD_PAD, y);
  ctx.stroke();
}

interface MeasuredTableRow {
  row: CardTableRow;
  lines: string[];
  height: number;
}

function measureTableRows(ctx: CanvasRenderingContext2D, rows: CardTableRow[]): MeasuredTableRow[] {
  return rows.map((row) => {
    const isTotal = row.tone === 'total';
    setFont(ctx, { weight: isTotal ? '700' : '500', size: isTotal ? 15 : 13 });
    const lines = wrapText(row.label, LABEL_COL_WIDTH, (s) => ctx.measureText(s).width);
    const height = Math.max(LINE_HEIGHT, lines.length * LINE_HEIGHT) + (isTotal ? 20 : 14);
    return { row, lines, height };
  });
}

function drawTable(
  ctx: CanvasRenderingContext2D,
  startY: number,
  headerLabel: string,
  measured: MeasuredTableRow[]
): number {
  let y = startY;
  setFont(ctx, { weight: '600', size: 11 });
  ctx.fillStyle = CARD_THEME.subtle;
  ctx.textAlign = 'left';
  ctx.fillText(headerLabel, CARD_PAD, y);
  ctx.textAlign = 'right';
  ctx.fillText('AMOUNT', CARD_WIDTH - CARD_PAD, y);
  y += 20;
  drawHLine(ctx, y, CARD_THEME.border);

  for (const entry of measured) {
    const isTotal = entry.row.tone === 'total';
    if (isTotal) {
      drawHLine(ctx, y, CARD_THEME.ink, 1.5);
    }
    const rowTop = y + (isTotal ? 11 : 7);
    setFont(ctx, { weight: isTotal ? '700' : '500', size: isTotal ? 15 : 13 });
    ctx.fillStyle = entry.row.tone === 'muted' ? CARD_THEME.muted : CARD_THEME.ink;
    ctx.textAlign = 'left';
    entry.lines.forEach((line, idx) => {
      ctx.fillText(line, CARD_PAD, rowTop + idx * LINE_HEIGHT);
    });
    ctx.textAlign = 'right';
    ctx.fillText(entry.row.amount, CARD_WIDTH - CARD_PAD, rowTop);
    y += entry.height;
    if (!isTotal) {
      drawHLine(ctx, y, CARD_THEME.divider);
    }
  }
  ctx.textAlign = 'left';
  return y;
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  colors: { bg: string; border: string; text: string }
): number {
  setFont(ctx, { weight: '600', size: 11 });
  const textW = ctx.measureText(text).width;
  const pillW = textW + 16;
  const pillH = 22;
  drawRoundedRect(ctx, x, y, pillW, pillH, 11);
  ctx.fillStyle = colors.bg;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = colors.text;
  ctx.textAlign = 'left';
  ctx.fillText(text, x + 8, y + 5);
  return pillW;
}

function measurePillRowHeight(ctx: CanvasRenderingContext2D, tags: string[]): number {
  if (tags.length === 0) return 0;
  setFont(ctx, { weight: '600', size: 11 });
  let x = CARD_PAD;
  let rows = 1;
  for (const tag of tags) {
    const w = ctx.measureText(tag).width + 16;
    if (x + w > CARD_WIDTH - CARD_PAD && x > CARD_PAD) {
      rows += 1;
      x = CARD_PAD;
    }
    x += w + 6;
  }
  return rows * 28 + 6;
}

function drawPillRow(ctx: CanvasRenderingContext2D, tags: string[], startY: number): number {
  if (tags.length === 0) return startY;
  let x = CARD_PAD;
  let y = startY;
  const colors = { bg: CARD_THEME.accentSoft, border: CARD_THEME.accent, text: CARD_THEME.accent };
  for (const tag of tags) {
    setFont(ctx, { weight: '600', size: 11 });
    const estW = ctx.measureText(tag).width + 16;
    if (x + estW > CARD_WIDTH - CARD_PAD && x > CARD_PAD) {
      x = CARD_PAD;
      y += 28;
    }
    x += drawPill(ctx, tag, x, y, colors) + 6;
  }
  return y + 34;
}

function drawPaymentBox(
  ctx: CanvasRenderingContext2D,
  startY: number,
  business: BusinessProfile | null,
  qrImg: HTMLImageElement | null
): number {
  const hasUpi = Boolean(business?.upiId || business?.payeeName);
  if (!hasUpi && !qrImg) return startY;
  const boxH = qrImg ? QR_SIZE + 28 : 76;
  drawRoundedRect(ctx, CARD_PAD, startY, INNER_WIDTH, boxH, 8);
  ctx.fillStyle = CARD_THEME.surface;
  ctx.fill();
  ctx.strokeStyle = CARD_THEME.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  let textX = CARD_PAD + 16;
  if (qrImg) {
    const qrX = CARD_PAD + 14;
    const qrY = startY + 14;
    drawRoundedRect(ctx, qrX, qrY, QR_SIZE, QR_SIZE, 6);
    ctx.fillStyle = CARD_THEME.bg;
    ctx.fill();
    ctx.strokeStyle = CARD_THEME.border;
    ctx.stroke();
    const natW = qrImg.naturalWidth || QR_SIZE;
    const natH = qrImg.naturalHeight || QR_SIZE;
    const scale = Math.min((QR_SIZE - 8) / natW, (QR_SIZE - 8) / natH);
    const drawW = natW * scale;
    const drawH = natH * scale;
    ctx.drawImage(qrImg, qrX + (QR_SIZE - drawW) / 2, qrY + (QR_SIZE - drawH) / 2, drawW, drawH);
    textX = qrX + QR_SIZE + 18;
  }

  let ty = startY + (qrImg ? 26 : 16);
  setFont(ctx, { weight: '600', size: 11 });
  ctx.fillStyle = CARD_THEME.subtle;
  ctx.fillText('PAY VIA UPI', textX, ty);
  ty += 18;
  if (business?.upiId) {
    setFont(ctx, { weight: '700', size: 15 });
    ctx.fillStyle = CARD_THEME.ink;
    ctx.fillText(business.upiId, textX, ty);
    ty += 22;
  }
  if (business?.payeeName) {
    setFont(ctx, { weight: '500', size: 13 });
    ctx.fillStyle = CARD_THEME.muted;
    ctx.fillText(business.payeeName, textX, ty);
  }
  return startY + boxH;
}

function drawFooter(ctx: CanvasRenderingContext2D, y: number): void {
  drawHLine(ctx, y, CARD_THEME.divider);
  setFont(ctx, { weight: '500', size: 11 });
  ctx.fillStyle = CARD_THEME.subtle;
  ctx.textAlign = 'left';
  ctx.fillText('Thank you for your business.', CARD_PAD, y + 12);
  ctx.textAlign = 'right';
  ctx.fillText('Generated with PayVault', CARD_WIDTH - CARD_PAD, y + 12);
  ctx.textAlign = 'left';
}

export async function renderPaymentReminderCard(
  obligation: Obligation,
  business: BusinessProfile | null
): Promise<Blob> {
  const qrImg = await loadImageSafe(business?.qrImageDataUrl ?? '');
  const mctx = createMeasureContext();
  const measuredRows = measureTableRows(mctx, buildPaymentTableRows(obligation));
  const tableH = 20 + measuredRows.reduce((sum, r) => sum + r.height, 0);
  const pillsH = measurePillRowHeight(mctx, obligation.periodTags);
  const hasPayBox = Boolean(business?.upiId || business?.payeeName || qrImg);
  const payBoxH = hasPayBox ? (qrImg ? QR_SIZE + 28 : 76) + 22 : 0;
  const headerH = business?.businessName ? 116 : 92;
  const totalH = headerH + pillsH + tableH + payBoxH + 54;

  const { canvas, ctx } = createCardCanvas(totalH);
  let y = 28;
  setFont(ctx, { weight: '700', size: 11 });
  ctx.fillStyle = CARD_THEME.accent;
  ctx.fillText('PAYMENT REMINDER', CARD_PAD, y);
  if (obligation.overdueDays > 0) {
    const label = `OVERDUE ${obligation.overdueDays}D`;
    setFont(ctx, { weight: '600', size: 11 });
    const badgeW = ctx.measureText(label).width + 16;
    drawPill(ctx, label, CARD_WIDTH - CARD_PAD - badgeW, y - 4, {
      bg: CARD_THEME.dangerSoft,
      border: CARD_THEME.dangerBorder,
      text: CARD_THEME.danger
    });
  }
  y += 22;
  if (business?.businessName) {
    setFont(ctx, { weight: '700', size: 20 });
    ctx.fillStyle = CARD_THEME.ink;
    ctx.fillText(business.businessName, CARD_PAD, y);
    y += 28;
  }
  setFont(ctx, { weight: '600', size: 14 });
  ctx.fillStyle = CARD_THEME.ink;
  ctx.fillText(obligation.clientName, CARD_PAD, y);
  setFont(ctx, { weight: '500', size: 12 });
  ctx.fillStyle = CARD_THEME.muted;
  ctx.textAlign = 'right';
  ctx.fillText(`Due ${formatDate(obligation.dueDate)}`, CARD_WIDTH - CARD_PAD, y + 2);
  ctx.textAlign = 'left';
  y += 28;

  y = drawPillRow(ctx, obligation.periodTags, y);
  y = drawTable(ctx, y, 'SERVICE', measuredRows);
  if (hasPayBox) {
    y = drawPaymentBox(ctx, y + 20, business, qrImg);
  }
  drawFooter(ctx, y + 20);
  return canvasToPngBlob(canvas);
}

export async function renderEstimateCard(
  estimate: Estimate,
  business: BusinessProfile | null
): Promise<Blob> {
  const mctx = createMeasureContext();
  const measuredRows = measureTableRows(mctx, buildEstimateTableRows(estimate));
  const tableH = 20 + measuredRows.reduce((sum, r) => sum + r.height, 0);
  setFont(mctx, { weight: '400', size: 12 });
  const noteLines = estimate.notes
    ? wrapText(estimate.notes, INNER_WIDTH, (s) => mctx.measureText(s).width)
    : [];
  const notesH = noteLines.length > 0 ? 28 + noteLines.length * 17 + 16 : 0;
  const headerH = business?.businessName ? 136 : 110;
  const totalH = headerH + tableH + notesH + 56;

  const { canvas, ctx } = createCardCanvas(totalH);
  const term = formatPeriod(estimate.billingTerm, estimate.customDays);
  let y = 28;
  setFont(ctx, { weight: '700', size: 11 });
  ctx.fillStyle = CARD_THEME.accent;
  ctx.fillText(`ESTIMATE · ${term.toUpperCase()}`, CARD_PAD, y);
  ctx.fillStyle = CARD_THEME.subtle;
  ctx.textAlign = 'right';
  ctx.fillText(estimate.estimateNumber, CARD_WIDTH - CARD_PAD, y);
  ctx.textAlign = 'left';
  y += 22;

  if (business?.businessName) {
    setFont(ctx, { weight: '700', size: 20 });
    ctx.fillStyle = CARD_THEME.ink;
    ctx.fillText(business.businessName, CARD_PAD, y);
    y += 28;
  }
  setFont(ctx, { weight: '600', size: 14 });
  ctx.fillStyle = CARD_THEME.ink;
  ctx.fillText(estimate.clientName, CARD_PAD, y);
  if (estimate.dueDate) {
    setFont(ctx, { weight: '500', size: 12 });
    ctx.fillStyle = CARD_THEME.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`Valid until ${formatDate(estimate.dueDate)}`, CARD_WIDTH - CARD_PAD, y + 2);
    ctx.textAlign = 'left';
  }
  y += 20;
  setFont(ctx, { weight: '500', size: 13 });
  ctx.fillStyle = CARD_THEME.muted;
  ctx.fillText(estimate.title, CARD_PAD, y);
  y += 28;

  y = drawTable(ctx, y, 'INCLUDED SERVICE', measuredRows);
  if (noteLines.length > 0) {
    y += 20;
    setFont(ctx, { weight: '600', size: 11 });
    ctx.fillStyle = CARD_THEME.subtle;
    ctx.fillText('NOTES', CARD_PAD, y);
    y += 16;
    setFont(ctx, { weight: '400', size: 12 });
    ctx.fillStyle = CARD_THEME.muted;
    noteLines.forEach((line, idx) => {
      ctx.fillText(line, CARD_PAD, y + idx * 17);
    });
    y += noteLines.length * 17;
  }
  drawFooter(ctx, y + 22);
  return canvasToPngBlob(canvas);
}
