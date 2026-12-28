/**
 * Structured error codes returned by deterministic tools and surfaced via MCP.
 */
export type ErrorCode =
  | "CONFIG_INVALID"
  | "CAPABILITY_UNAVAILABLE"
  | "DUPLICATE_PRODUCT"
  | "MEDIA_INVALID"
  | "APPROVAL_REQUIRED"
  | "UPLOAD_OUTCOME_UNKNOWN"
  | "BIO_SYNC_PENDING"
  | "GIT_CONFLICT"
  | "CRITIC_GUARD_BLOCKED"
  | "NOT_FOUND"
  | "INVALID_TRANSITION"
  | "STORAGE_ERROR"
  | "EXTERNAL_API_ERROR";

export class HarnessError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "HarnessError";
    this.code = code;
    this.details = details;
  }
}

export function isHarnessError(err: unknown): err is HarnessError {
  return err instanceof HarnessError;
}
