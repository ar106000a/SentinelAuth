import { ContentfulStatusCode } from "hono/utils/http-status";
import { waitText } from "./wait";

export class AppError extends Error {
  constructor(
    public message: string,
    public statusCode: ContentfulStatusCode = 500,
    public code: string = "INTERNAL_ERROR"
  ) {
    super(message);
    this.name = "AppError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
export class ValidationError extends AppError {
  constructor(message: string, code: string = "VALIDATION_ERROR") {
    super(message, 400, code);
  }
}

export class AuthenticationError extends AppError {
  constructor(
    message: string = "Authentication failed",
    code: string = "AUTHENTICATION_ERROR"
  ) {
    super(message, 401, code);
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string = "Access denied", code: string = "FORBIDDEN") {
    super(message, 403, code);
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string) {
    super(`${resource} not found`, 404, "NOT_FOUND");
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code: string = "CONFLICT") {
    super(message, 409, code);
  }
}

export class SecurityViolationError extends AppError {
  constructor(message: string) {
    super(message, 500, "SECURITY_VIOLATION");
  }
}

export class RateLimitError extends AppError {
  constructor(
    /** Seconds; sent as the Retry-After header by the error handler. */
    public retryAfter: number,
    reason: string = "Too many requests",
    advice: string = ""
  ) {
    super(
      `${reason}. Try again in ${waitText(retryAfter)}. ${advice}`.trim(),
      429,
      "RATE_LIMITED"
    );
  }
}
