import { generate as otplibGenerate } from "otplib";
import { redis } from "../../lib/redis.js";

const STEP_MS = 30_000;
const SAFETY_MS = 3_000;

/**
 * Drop-in replacement for otplib's `generate` in tests.
 *
 * The server accepts a code for one step after it changes. Waiting for a new
 * step when fewer than SAFETY_MS remain keeps slow test runs well inside that.
 *
 * It also accepts each code once. Tests are quicker than the 30 seconds it
 * takes to get another, so a newly made code counts as unused.
 */
export async function generate(
  opts: Parameters<typeof otplibGenerate>[0]
): Promise<string> {
  const remaining = STEP_MS - (Date.now() % STEP_MS);
  if (remaining < SAFETY_MS) {
    await new Promise((resolve) => setTimeout(resolve, remaining + 50));
  }
  const used = await redis.keys("totp-used:*");
  if (used.length > 0) await redis.del(used);
  return otplibGenerate(opts);
}
