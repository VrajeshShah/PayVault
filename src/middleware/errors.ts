import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppEnv } from '../env';

export class AppError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;

  constructor(status: ContentfulStatusCode, code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

export function handleAppError(err: unknown, c: Context<AppEnv>): Response {
  const requestId = c.get('requestId') ?? '';
  if (err instanceof AppError) {
    return c.json({ error: { code: err.code, message: err.message } }, err.status);
  }
  const message = err instanceof Error ? err.message : 'unknown error';
  console.error(JSON.stringify({ level: 'error', requestId, path: c.req.path, message }));
  return c.json(
    { error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred' } },
    500
  );
}
