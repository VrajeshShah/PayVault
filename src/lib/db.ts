export const DEFAULT_PAGE_LIMIT = 25;
export const MAX_PAGE_LIMIT = 100;

export function normalizePagination(limit: number, offset: number): { limit: number; offset: number } {
  const safeLimit = !Number.isFinite(limit) || limit <= 0 ? DEFAULT_PAGE_LIMIT : Math.min(Math.trunc(limit), MAX_PAGE_LIMIT);
  const safeOffset = !Number.isFinite(offset) || offset < 0 ? 0 : Math.trunc(offset);
  return { limit: safeLimit, offset: safeOffset };
}

export function generateHexId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function utcNowRFC3339(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function escapeLikePattern(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export async function getSchemaVersion(db: D1Database): Promise<number> {
  try {
    const row = await db.prepare('SELECT COALESCE(MAX(id), 0) AS version FROM d1_migrations').first<{ version: number }>();
    return typeof row?.version === 'number' ? row.version : 0;
  } catch {
    return 0;
  }
}
