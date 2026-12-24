import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "crypto";
import { generate, generateSecret } from "otplib";
import { verifyTotpCode } from "../services/two-factor.service.js";
import { encryptMfaSecret } from "../utils/crypto.js";

// The last second of a 30-second step, when a typed code is about to change.
const NOW = 1_800_000_029;

describe("authenticator code window", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    [-2, false],
    [-1, true],
    [0, true],
    [1, true],
    [2, false],
  ])("code from %i steps away: accepted = %s", async (steps, accepted) => {
    const secret = generateSecret();
    const token = await generate({ secret, epoch: NOW + steps * 30 });
    expect(
      await verifyTotpCode(randomUUID(), encryptMfaSecret(secret), token)
    ).toBe(accepted);
  });
});
