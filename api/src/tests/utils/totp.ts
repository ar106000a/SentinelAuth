import { generate as otplibGenerate } from "otplib";

const STEP_MS = 30_000;
const SAFETY_MS = 3_000;

/**
 * Drop-in replacement for otplib's `generate` in tests.
 *
 * The server verifies TOTP codes with zero step tolerance, so a code generated
 * in the last moments of a 30 s step can be rejected once argon2 and the DB
 * round-trips push verification into the next step. Wait for the next step
 * when fewer than SAFETY_MS remain.
 */
export async function generate(
  opts: Parameters<typeof otplibGenerate>[0]
): Promise<string> {
  const remaining = STEP_MS - (Date.now() % STEP_MS);
  if (remaining < SAFETY_MS) {
    await new Promise((resolve) => setTimeout(resolve, remaining + 50));
  }
  return otplibGenerate(opts);
}
