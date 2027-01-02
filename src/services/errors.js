// src/services/errors.js
// Standardized error class and Postgres/Supabase error translator.

export class ServiceError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string, status?: number, cause?: unknown }} [meta]
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = 'ServiceError';
    this.code = meta.code || 'SERVICE_ERROR';
    this.status = meta.status || 400;
    this.cause = meta.cause;
  }
}

/**
 * Translates raw Supabase / PostgREST / Postgres errors into friendly messages.
 * @param {any} error
 * @param {string} fallbackMessage
 * @returns {ServiceError}
 */
export function toServiceError(error, fallbackMessage = 'An unexpected error occurred.') {
  if (!error) return new ServiceError(fallbackMessage);
  if (error instanceof ServiceError) return error;

  const code = error.code || '';
  const message = error.message || fallbackMessage;

  if (code === '23505') {
    return new ServiceError(
      'This record already exists. Duplicate submission is not allowed.',
      { code, status: 409, cause: error }
    );
  }

  if (code === '42501') {
    return new ServiceError(
      'You do not have permission to perform this action.',
      { code, status: 403, cause: error }
    );
  }

  if (code === '23514') {
    return new ServiceError(
      'One or more fields did not meet the required constraints.',
      { code, status: 422, cause: error }
    );
  }

  // P0001 = explicit RAISE EXCEPTION from our PostgreSQL RPC functions
  if (code === 'P0001') {
    return new ServiceError(message, { code, status: 400, cause: error });
  }

  return new ServiceError(message || fallbackMessage, {
    code: code || 'SUPABASE_ERROR',
    status: error.status || 500,
    cause: error,
  });
}

/**
 * Returns true if the error indicates an RPC function is not yet deployed in Postgres
 * (PostgREST PGRST202 / Postgres 42883), allowing graceful fallback to table operations.
 */
export function isMissingRpcError(error) {
  if (!error) return false;
  return error.code === 'PGRST202' || error.code === '42883';
}
