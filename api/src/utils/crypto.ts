import argon2 from "argon2";
import forge from "node-forge";
import {
  randomBytes,
  createHash,
  randomInt,
  createCipheriv,
  createDecipheriv,
  timingSafeEqual as cryptoTimingSafeEqual,
} from "crypto";
import { env } from "../config/env";
import { SECRET_KEY_PREFIX } from "../lib/api-keys";

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: env.ARGON2_MEMORY_COST,
    timeCost: env.ARGON2_TIME_COST,
    parallelism: 1,
  });
}
let dummyHash: Promise<string> | null = null;

/**
 * Runs a password check against a throwaway hash. Call it when the account
 * doesn't exist, so that answer takes as long as a wrong password and
 * response timing can't reveal which emails are registered.
 */
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword(randomBytes(16).toString("hex"));
  await verifyPassword(await dummyHash, password);
}

export async function verifyPassword(
  hash: string,
  password: string
): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    //TODO: watch for operational errors vs malformed hashes attack.
    return false;
  }
}

export function generateRSAKeyPair(): {
  publicKey: string;
  privateKey: string;
} {
  //generate pair of keys..One for signing, one for verifying, (the bits param is the size of generated key, and the e is a start exponent for generation, a seed)
  const keypair = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 }); //e:0x10001 is 65537 in decimel(the standard exponent)

  //converting the keypair into distinct, human readable format PEM(Privacy-Enhanced-Mail)
  const publicKey = forge.pki.publicKeyToPem(keypair.publicKey);
  const privateKey = forge.pki.privateKeyToPem(keypair.privateKey);
  return { publicKey, privateKey };
}

/**
 * A tenant secret key, for servers only. Stored as a SHA-256 hash and shown
 * once. Keys issued before the publishable/secret split have no prefix; they
 * are treated as secret keys.
 */
export function generateSecretKey(): {
  rawSecret: string;
  secretKeyHash: string;
} {
  const rawSecret = SECRET_KEY_PREFIX + randomBytes(32).toString("hex");
  const secretKeyHash = createHash("sha256").update(rawSecret).digest("hex");

  return { rawSecret, secretKeyHash };
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

// console.log(generateRSAKeyPair()); //use this for testing the key-generation

export function generateOtp(): {
  rawOtp: string;
  otpHash: string;
} {
  // 6-digit cryptographically secure OTP , upper bound is exclusive
  const rawOtp = String(randomInt(100000, 1000000)).padStart(6, "0");

  const otpHash = createHash("sha256").update(rawOtp).digest("hex");

  return { rawOtp, otpHash };
}

export function encryptPrivateKey(privateKey: string): string {
  const key = Buffer.from(env.MASTER_ENCRYPTION_KEY, "hex");
  const iv = randomBytes(15);
  const cipher = createCipheriv("aes-256-ocb", key, iv, { authTagLength: 16 });
  const encrypted = Buffer.concat([
    cipher.update(privateKey, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  const result = `${iv.toString("hex")}:${encrypted.toString("hex")}:${tag.toString("hex")}`;
  // console.log("Saving to DB:", result);
  return result;
}

export function decryptPrivateKey(stored: string): string {
  if (!stored) {
    throw new Error("Private key is missing or undefined");
  }
  const parts = stored.split(":");

  // LOG THIS TO SEE WHAT'S ACTUALLY IN THE DB
  if (parts.length !== 3) {
    throw new Error(
      `Invalid encrypted key format! Expected 3 parts, got ${parts.length}.`
    );
  }
  const [ivHex, encryptedHex, tagHex] = stored.split(":");
  const key = Buffer.from(env.MASTER_ENCRYPTION_KEY, "hex");
  const iv = Buffer.from(ivHex, "hex");
  const encrypted = Buffer.from(encryptedHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const decipher = createDecipheriv("aes-256-ocb", key, iv, {
    authTagLength: 16,
  });
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]).toString("utf8");
  // if (!decrypted.includes("-----BEGIN")) {
  //   // return `-----BEGIN RSA PRIVATE KEY-----\n${decrypted}\n-----END RSA PRIVATE KEY-----`;
  //   throw new Error("Decrypted private key has invalid format");
  // }
  return decrypted;
}
export function encryptMfaSecret(secret: string): string {
  return encryptPrivateKey(secret);
}
export function decryptMfaSecret(stored: string): string {
  return decryptPrivateKey(stored);
}

/**
 * Encrypt the successor refresh token for grace-window idempotency storage.
 * Uses AES-256-GCM with the REFRESH_SUCCESSOR_ENC_KEY env var (64 hex chars).
 * Returns "<ivHex>:<ciphertextHex>:<tagHex>".
 */
export function encryptSuccessor(plaintext: string): string {
  //TODO: do not use this in production, at least review it once before deployment
  const keyHex = process.env.REFRESH_SUCCESSOR_ENC_KEY ?? "a".repeat(64);
  const key = Buffer.from(keyHex, "hex");
  const iv = randomBytes(12); // 12-byte IV for GCM
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${encrypted.toString("hex")}:${tag.toString("hex")}`;
}

/**
 * Decrypt a successor refresh token stored in the history row.
 * Returns the plaintext token string or throws on tampered/invalid data.
 */
export function decryptSuccessor(stored: string): string {
  const parts = stored.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid successor ciphertext format");
  }
  const [ivHex, ciphertextHex, tagHex] = parts;
  const keyHex = process.env.REFRESH_SUCCESSOR_ENC_KEY ?? "a".repeat(64);
  const key = Buffer.from(keyHex, "hex");
  const iv = Buffer.from(ivHex, "hex");
  const ciphertext = Buffer.from(ciphertextHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}

/** Timing-safe equality check for two equal-length hex strings. */
export function timingSafeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return cryptoTimingSafeEqual(aBuf, bBuf);
}

/**
 * ============================================================
 * TODO: SECURITY ENHANCEMENTS BEFORE PRODUCTION DEPLOYMENT
 * ============================================================
 *
 * 1. ENCRYPTION KEY MANAGEMENT
 *    - Remove the hardcoded fallback for REFRESH_SUCCESSOR_ENC_KEY.
 *    - Enforce strict startup validation for all encryption keys:
 *      correct length, valid hexadecimal format, and mandatory presence.
 *    - Use separate encryption keys for RSA private keys, MFA
 *      secrets, and refresh token successors.
 *    - Implement encryption key versioning and a key rotation
 *      mechanism without losing access to existing ciphertexts.
 *
 * 2. ENCRYPTION HARDENING
 *    - Evaluate standardizing authenticated encryption on AES-256-GCM.
 *    - Ensure nonce/IV uniqueness for every encryption under
 *      the same key.
 *    - Validate IV, ciphertext, and authentication tag formats
 *      before attempting decryption.
 *
 * 3. OTP SECURITY
 *    - Consider using HMAC-SHA256 with a server-side pepper
 *      instead of plain SHA-256 for OTP storage.
 *    - Enforce OTP expiration, maximum verification attempts,
 *      one-time use, and rate limiting.
 *
 * 4. RSA KEY MANAGEMENT
 *    - Evaluate upgrading RSA key generation from 2048 to 3072 bits.
 *    - Ensure private keys are always encrypted at rest.
 *    - Never expose private keys through API responses or logs.
 *
 * 5. ERROR HANDLING & TESTING
 *    - Add tests for malformed ciphertexts, incorrect encryption
 *      keys, invalid authentication tags, and tampered data.
 *    - Ensure cryptographic failures never expose plaintext,
 *      secrets, or sensitive internal information.
 *    - Review timing-safe comparisons wherever sensitive values
 *      are compared manually.
 *
 * 6. PRODUCTION VALIDATION
 *    - Benchmark Argon2id parameters under production-like load.
 *    - Audit cryptographic dependencies and keep them updated.
 *    - Verify that all encryption keys are managed securely
 *      outside the database and source control.
 *
 * ============================================================
 */
