/* eslint-disable no-console -- command-line script: output is the interface */
/**
 * Helps a customer who can't get into their dashboard. Check who is asking
 * first: a message from anywhere but their admin email isn't enough.
 *
 *   pnpm --filter @sentinelauth/api customer-2fa show <admin email>
 *   pnpm --filter @sentinelauth/api customer-2fa request <admin email>
 *     Lost phone and recovery codes. Emails the owner, who can stop it.
 *   pnpm --filter @sentinelauth/api customer-2fa finish <admin email>
 *     72 hours later: two-factor off, and a new password by email.
 *   pnpm --filter @sentinelauth/api customer-2fa unfreeze <admin email>
 *     After "This wasn't me": the same, at once.
 *
 * In production: docker compose … exec api node dist/scripts/customer-2fa.js …
 */
import { adminPool, pool } from "../db";
import { backgroundWorkDone } from "../lib/background";
import { redis } from "../lib/redis";
import {
  findCustomer,
  finishCustomerReset,
  requestCustomerReset,
  unfreezeCustomer,
} from "../services/customer-recovery.service";

const next =
  'They can now choose a new password with "Forgot password?" and sign in.';

const ACTIONS: Record<string, (email: string) => Promise<string>> = {
  show: async () => "",
  request: async (email) =>
    `The owner was emailed. Finish after ${(await requestCustomerReset(email)).toISOString()}.`,
  finish: async (email) => {
    await finishCustomerReset(email);
    return `Two-factor is off. ${next}`;
  },
  unfreeze: async (email) => {
    await unfreezeCustomer(email);
    return `The account isn't frozen any more. ${next}`;
  },
};

async function main() {
  const [action = "", email = ""] = process.argv.slice(2);
  if (!Object.hasOwn(ACTIONS, action) || !email) {
    throw new Error(
      `Usage: customer-2fa ${Object.keys(ACTIONS).join("|")} <admin email>`
    );
  }
  const done = await ACTIONS[action](email);
  const tenant = await findCustomer(email);
  console.log(`${tenant.name} (${tenant.adminEmail})`);
  console.log(`  two-factor  ${tenant.mfaEnabled ? "on" : "off"}`);
  console.log(`  frozen      ${tenant.frozenAt?.toISOString() ?? "no"}`);
  console.log(
    `  request     ${tenant.mfaResetRequestedAt?.toISOString() ?? "none"}`
  );
  if (done) console.log(done);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await backgroundWorkDone();
    await pool.end();
    await adminPool.end();
    redis.disconnect();
  });
