import { Context } from "hono";
import { AppError, RateLimitError } from "../utils/error";
import { errorResponse } from "../utils/response";

const UNIQUE_VIOLATION = "23505";

/** The answer to anything a middleware or route throws. */
export function answerError(error: Error, c: Context): Response {
  if (error instanceof RateLimitError) {
    c.header("Retry-After", error.retryAfter.toString());
  }
  if (error instanceof AppError) {
    return errorResponse(c, error.message, error.statusCode, error.code);
  }
  // Drizzle puts the database's own error in `cause`.
  const { code } = (error.cause ?? {}) as { code?: string };
  if (code === UNIQUE_VIOLATION) {
    return errorResponse(c, "Resource already exists", 409, "CONFLICT");
  }

  console.error("unhandled error:", error);
  return errorResponse(c, "Internal server error", 500, "INTERNAL_ERROR");
}
