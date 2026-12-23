/**
 * Cloudflare Turnstile: tells people from scripts on sign-up forms. The form
 * shows Cloudflare's widget (site key, public) and sends us the answer it got;
 * we ask Cloudflare whether that answer is real (secret key).
 */
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 4000;

/** Longest answer the widget can give. */
export const MAX_TURNSTILE_TOKEN_LENGTH = 2048;

export type TurnstileResult =
  | "passed"
  /** Made up, expired or used before. */
  | "failed"
  /** Cloudflare doesn't know this secret key. */
  | "secret_key_refused"
  /** No usable reply from Cloudflare. */
  | "unreachable";

export async function verifyTurnstile(
  secretKey: string,
  token: string
): Promise<TurnstileResult> {
  try {
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The visitor's address is left out: they may reach Cloudflare over IPv6
      // and us over IPv4, and a mismatch would refuse a real person.
      body: JSON.stringify({ secret: secretKey, response: token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // Refusals come as JSON too, whatever the status.
    const reply = (await res.json()) as {
      success?: boolean;
      "error-codes"?: string[];
    };
    if (reply.success === true) return "passed";
    const codes = reply["error-codes"] ?? [];
    if (
      codes.includes("invalid-input-secret") ||
      codes.includes("missing-input-secret")
    ) {
      return "secret_key_refused";
    }
    return codes.includes("invalid-input-response") ||
      codes.includes("missing-input-response") ||
      codes.includes("timeout-or-duplicate")
      ? "failed"
      : "unreachable"; // internal-error, or not an answer we know
  } catch {
    return "unreachable";
  }
}
