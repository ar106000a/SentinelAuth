import { generate as otplibGenerate } from "otplib";

const STEP_MS = 30_000;
const SAFETY_MS = 3_000;

/**
 * Drop-in replacement for otplib's `generate` in tests.
 *
 * The server accepts a code for one step after it changes. Waiting for a new
 * step when fewer than SAFETY_MS remain keeps slow test runs well inside that.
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
