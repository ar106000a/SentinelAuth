// import "dotenv/config";
import { vi } from "vitest";
import { env } from "../config/env";
import { pool, adminPool } from "../db";
import { backgroundWorkDone } from "../lib/background";
import { redis } from "../lib/redis";

vi.mock("../services/hibp.service.js", () => ({
  isPasswordPwned: vi.fn().mockResolvedValue(false),
}));

// Never call the live AI risk engine from tests. Its score depends on the
// wall-clock UTC hour versus the user's login-hour profile, so a run crossing
// an hour boundary flips plain logins into mfaRequired. Use the fail-open
// neutral score; files that test risk-based MFA override this mock.
vi.mock("../services/risk.service.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../services/risk.service.js")>();
  return { ...actual, getRiskScore: vi.fn().mockResolvedValue(0.5) };
});

// A developer's own .env must not turn on the bot check for sign-ups in tests,
// or make someone the owner.
env.OWNER_EMAIL = undefined;
env.TURNSTILE_SITE_KEY = undefined;
env.TURNSTILE_SECRET_KEY = undefined;

// Default to 1 proxy hop in test runs so that test requests using x-forwarded-for
// resolve to the provided IP address.
process.env.TRUSTED_PROXY_HOPS = "1";

afterAll(async () => {
  await backgroundWorkDone();
  await pool.end();
  await adminPool.end();
  redis.disconnect();
});
