import { ForbiddenError, ValidationError } from "../utils/error";
import { isRateLimitDisabled, limit, otpLayer } from "../lib/rate-limiter";
import { isPasswordPwned } from "./hibp.service";

/*
 * Rules for accounts whose email was never confirmed, shared by an app's
 * users and our own customers.
 *
 * Anyone can sign up with someone else's email, so until the emailed code is
 * entered nobody owns the account, whatever password it was created with.
 * Signing in or signing up again sends a new code, and the password that
 * comes with the correct code is the one the account gets. It is never taken
 * from an earlier attempt: a stranger could time one so that the owner's code
 * confirms the stranger's password.
 */

/** How long an emailed sign-up code works. */
export const SIGNUP_CODE_MS = 10 * 60 * 1000;

const MAX_PASSWORD_LENGTH = 128;

/** The rules for a new password. Throws a ValidationError to show as it is. */
export async function assertPasswordAllowed(
  password: string,
  minLength: number
): Promise<void> {
  if (password.length < minLength) {
    throw new ValidationError(
      `Password must be at least ${minLength} characters`
    );
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new ValidationError(
      `Password must be at most ${MAX_PASSWORD_LENGTH} characters`
    );
  }
  if (await isPasswordPwned(password)) {
    throw new ValidationError(
      "This password has appeared in a known data breach. Please choose a different password."
    );
  }
}

/**
 * Takes one of an address's sign-up codes: 1 a minute, 5 an hour, 10 a day,
 * so nobody can flood an inbox or keep guessing codes. Returns the seconds to
 * wait when there is none left, else 0.
 */
export async function takeSignupCode(
  scope: string,
  email: string
): Promise<number> {
  if (isRateLimitDisabled()) return 0;
  const result = await limit([
    otpLayer("otp-gen-min:signup", scope, email, 1, 1 / 60),
    otpLayer("otp-gen-hour:signup", scope, email, 5, 5 / 3600),
    otpLayer("otp-gen-day:signup", scope, email, 10, 10 / 86400),
  ]);
  if (result.allowed) return 0;
  console.warn(
    // No email here: it is personal data.
    JSON.stringify({
      signal: "otp_generation_throttled",
      scope,
      eventType: "email_verification",
    })
  );
  return Math.max(1, result.resetInSeconds);
}

export const NEW_CODE_SENT =
  "We sent a new code to your email. Enter it to confirm the address.";

/** What to tell someone who has to wait `seconds` for their next code. */
export function waitForCode(seconds: number): string {
  const wait =
    seconds <= 60
      ? "a minute"
      : seconds < 3600
        ? `${Math.ceil(seconds / 60)} minutes`
        : `${Math.ceil(seconds / 3600)} hours`;
  return `Enter the last code we emailed you, or ask for another in ${wait}.`;
}

/** The answer to signing in before the email is confirmed. */
export function emailNotVerified(message: string): ForbiddenError {
  return new ForbiddenError(message, "EMAIL_NOT_VERIFIED");
}
