import { expect, it } from "vitest";
import { env } from "../config/env";
import { decryptSuccessor, encryptSuccessor } from "../utils/crypto";

it("protects the stored refresh token with the configured key", () => {
  const configured = env.REFRESH_SUCCESSOR_ENC_KEY;
  const stored = encryptSuccessor("refresh-token");
  expect(decryptSuccessor(stored)).toBe("refresh-token");
  try {
    env.REFRESH_SUCCESSOR_ENC_KEY = "b".repeat(64);
    expect(() => decryptSuccessor(stored)).toThrow();
  } finally {
    env.REFRESH_SUCCESSOR_ENC_KEY = configured;
  }
});
