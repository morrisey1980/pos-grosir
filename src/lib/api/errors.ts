// lib/api/errors.ts — AppError + pemetaan ke envelope error (§3.1, §3.12)

import type { ApiErrorCode } from "@/lib/domain/types";

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  INVALID_CREDENTIALS: 401,
  RATE_LIMITED: 429,
  SESSION_EXPIRED: 401,
  UNAUTHENTICATED: 401,
  PERMISSION_DENIED: 403,
  SCOPE_DENIED: 403,
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  SKU_TAKEN: 409,
  BARCODE_TAKEN: 409,
  USERNAME_TAKEN: 409,
  MOQ_VIOLATION: 422,
  STOCK_INSUFFICIENT: 422,
  CREDIT_LIMIT_EXCEEDED: 422,
  PAYMENT_EXCEEDS_REMAINING: 422,
  PAYMENT_INSUFFICIENT: 422,
  SALE_NOT_TEMPO: 422,
  ALREADY_EXISTS: 409,
  ALREADY_VOIDED: 422,
  PRICE_RECOMPUTED: 409,
  SYNC_BATCH_INVALID: 400,
  SYNC_IN_PROGRESS: 409,
  MAINTENANCE_MODE: 503,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly fields?: Record<string, string>;

  constructor(
    code: ApiErrorCode,
    message?: string,
    opts?: { fields?: Record<string, string>; status?: number }
  ) {
    super(message ?? code);
    this.name = "AppError";
    this.code = code;
    this.status = opts?.status ?? STATUS_BY_CODE[code] ?? 500;
    this.fields = opts?.fields;
  }

  static notFound(message = "Data tidak ditemukan"): AppError {
    return new AppError("NOT_FOUND", message);
  }
}

export const isAppError = (e: unknown): e is AppError => e instanceof AppError;

export const statusForCode = (code: ApiErrorCode): number =>
  STATUS_BY_CODE[code] ?? 500;
