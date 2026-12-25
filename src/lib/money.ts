import { AppError } from '../middleware/errors';

export const MAX_AMOUNT_PAISE = 999_999_999_999;

export function validatePositivePaise(value: number, fieldName: string): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_AMOUNT_PAISE) {
    throw new AppError(400, 'INVALID_INPUT', `invalid input: ${fieldName} must be a positive integer in paise`);
  }
  return value;
}

export function validateNonNegativePaise(value: number, fieldName: string): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_AMOUNT_PAISE) {
    throw new AppError(400, 'INVALID_INPUT', `invalid input: ${fieldName} must be a non-negative integer in paise`);
  }
  return value;
}

export async function assertClientAndService(
  db: D1Database,
  clientId: string,
  serviceId: string | null
): Promise<{ clientName: string; serviceName: string }> {
  const client = await db
    .prepare('SELECT id, name FROM clients WHERE id = ?')
    .bind(clientId)
    .first<{ id: string; name: string }>();
  if (!client) {
    throw new AppError(404, 'NOT_FOUND', 'client not found');
  }
  if (!serviceId) {
    return { clientName: client.name, serviceName: '' };
  }
  const service = await db
    .prepare('SELECT id, client_id, name FROM services WHERE id = ?')
    .bind(serviceId)
    .first<{ id: string; client_id: string; name: string }>();
  if (!service) {
    throw new AppError(404, 'NOT_FOUND', 'service not found');
  }
  if (service.client_id !== clientId) {
    throw new AppError(409, 'CONFLICT', 'service does not belong to client');
  }
  return { clientName: client.name, serviceName: service.name };
}
