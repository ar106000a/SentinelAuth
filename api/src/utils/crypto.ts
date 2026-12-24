import argon2 from "argon2";
import {
  randomBytes,
  createHash,
  createHmac,
  generateKeyPair,
  hkdfSync,
  randomInt,
  createCipheriv,
  createDecipheriv,
  timingSafeEqual as cryptoTimingSafeEqual,
} from "crypto";
import { promisify } from "util";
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

/**
 * A tenant's signing keys: the private one signs access tokens, the public one
 * verifies them. Made on another thread, because it takes long enough to hold
 * up every other request.
 */
export async function generateRSAKeyPair(): Promise<{
  publicKey: string;
  privateKey: string;
}> {
  return promisify(generateKeyPair)("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
  });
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

let otpKey: Buffer | null = null;

/**
 * How a one-time code is stored. The plain hash of six digits can be undone by
 * trying all of them, so someone who can read the database could use the codes
 * in it; this takes the server's key as well. A code hashed with `boundTo`
 * only fits together with that same value.
 */
export function hashOtp(code: string, boundTo: string = ""): string {
  otpKey ??= Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(env.MASTER_ENCRYPTION_KEY, "hex"),
      "",
      "one-time codes",
      32
    )
  );
  return createHmac("sha256", otpKey)
    .update(`${boundTo}:${code}`)
    .digest("hex");
}

export function generateOtp(boundTo?: string): {
  rawOtp: string;
  otpHash: string;
} {
  // 6-digit cryptographically secure OTP , upper bound is exclusive
  const rawOtp = String(randomInt(100000, 1000000)).padStart(6, "0");

  return { rawOtp, otpHash: hashOtp(rawOtp, boundTo) };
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
 * Uses AES-256-GCM with REFRESH_SUCCESSOR_ENC_KEY (64 hex chars).
 * Returns "<ivHex>:<ciphertextHex>:<tagHex>".
 */
export function encryptSuccessor(plaintext: string): string {
  const key = Buffer.from(env.REFRESH_SUCCESSOR_ENC_KEY, "hex");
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
  const key = Buffer.from(env.REFRESH_SUCCESSOR_ENC_KEY, "hex");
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
