import { z } from 'zod';
import { AppError } from '../middleware/errors';

export const MAX_NAME_LEN = 160;
export const MAX_PHONE_LEN = 40;
export const MAX_EMAIL_BYTES = 254;
export const MAX_TEXT_LEN = 2000;

export function runeLength(value: string): number {
  return Array.from(value).length;
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const DECIMAL_INT_RE = /^-?\d+$/;

export function isValidBareEmail(email: string): boolean {
  if (runeLength(email) > MAX_EMAIL_BYTES) {
    return false;
  }
  if (/[\s<>]/.test(email) || CONTROL_CHAR_RE.test(email)) {
    return false;
  }
  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex !== email.lastIndexOf('@') || atIndex === email.length - 1) {
    return false;
  }
  const domain = email.slice(atIndex + 1);
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    return false;
  }
  return true;
}

export function assertNoControlChars(field: string, raw: string): void {
  if (CONTROL_CHAR_RE.test(raw)) {
    throw new AppError(400, 'INVALID_INPUT', `invalid input: ${field} contains unsupported control characters`);
  }
}

export function validateMaxRunes(field: string, value: string, maxLen: number): string {
  if (CONTROL_CHAR_RE.test(value) && (field.includes('name') || field === 'title' || field === 'month tag')) {
    throw new AppError(400, 'INVALID_INPUT', `invalid input: ${field} contains unsupported control characters`);
  }
  if (runeLength(value) > maxLen) {
    throw new AppError(400, 'INVALID_INPUT', `invalid input: ${field} exceeds ${maxLen} characters`);
  }
  return value;
}

export const MAX_ID_LEN = 128;

export function requireTrimmedId(raw: string, label: string): string {
  assertNoControlChars(label, raw);
  const id = raw.trim();
  if (!id) {
    throw new AppError(400, 'INVALID_INPUT', `invalid input: ${label} is required`);
  }
  if (id.length > MAX_ID_LEN) {
    throw new AppError(400, 'INVALID_INPUT', `invalid input: ${label} is malformed`);
  }
  return id;
}

async function readBodyWithByteLimit(req: Request, maxBytes: number): Promise<string> {
  const cl = req.headers.get('Content-Length');
  if (cl !== null && /^\d+$/.test(cl.trim()) && Number(cl.trim()) > maxBytes) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'request body exceeds maximum allowed size');
  }
  if (!req.body) {
    return '';
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'request body exceeds maximum allowed size');
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export async function parseJsonBody<T>(req: Request, schema: z.ZodType<T>, maxBytes = 65536): Promise<T> {
  const rawContentType = req.headers.get('Content-Type') ?? '';
  const mediaType = rawContentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mediaType !== 'application/json') {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
  }
  const text = await readBodyWithByteLimit(req, maxBytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppError(400, 'INVALID_JSON', 'invalid JSON request body');
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    const first = result.error.issues[0];
    const msg = first ? `${first.path.join('.') || 'body'}: ${first.message}` : 'invalid request body';
    throw new AppError(400, 'INVALID_INPUT', msg);
  }
  return result.data;
}

export function parseIntQueryParam(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!DECIMAL_INT_RE.test(trimmed)) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid pagination query parameter');
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < -1_000_000 || num > 1_000_000) {
    throw new AppError(400, 'INVALID_INPUT', 'invalid pagination query parameter');
  }
  return num;
}
