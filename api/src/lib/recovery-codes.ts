/**
 * Recovery codes: what someone types at sign-in when they don't have their
 * phone. Each replaces the phone once, never the password.
 *
 * A code is 24 characters, 120 random bits, so nobody can guess one, not even
 * with a copy of the database. Only keyed hashes are stored. The hash also
 * covers the account and the set the code was made in: copied to another
 * account, or kept from an older set, it fits nothing.
 */
import { createHmac, hkdfSync, randomInt, randomUUID } from "crypto";
import { env } from "../config/env";
import { timingSafeEqual } from "../utils/crypto";

export const RECOVERY_CODE_COUNT = 10;
const LENGTH = 24;
const GROUP = 4;

// Crockford's base 32: no I, L, O or U.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

// Says which key made a hash, so that the key can be replaced one day.
const KEY_VERSION = "v1";
let key: Buffer | null = null;

function hash(code: string, setId: string, owner: string): string {
  key ??= Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(env.MASTER_ENCRYPTION_KEY, "hex"),
      "",
      "recovery codes",
      32
    )
  );
  const mac = createHmac("sha256", key).update(`${owner}:${setId}:${code}`);
  return `${KEY_VERSION}.${mac.digest("hex")}`;
}

function randomCode(): string {
  return Array.from(
    { length: LENGTH },
    () => ALPHABET[randomInt(ALPHABET.length)]
  ).join("");
}

/** What was typed, the way it is hashed. Null: it can't be a recovery code. */
function normalize(typed: string): string | null {
  const code = typed
    .toUpperCase()
    .replace(/[\s\p{Pd}]/gu, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  const complete =
    code.length === LENGTH && [...code].every((c) => ALPHABET.includes(c));
  return complete ? code : null;
}

/** New codes for `owner`. `codes` is for showing once, `hashes` for storing. */
export function makeRecoveryCodes(owner: string): {
  codes: string[];
  setId: string;
  hashes: string[];
} {
  const setId = randomUUID();
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, randomCode);
  return {
    codes: codes.map((code) =>
      code.match(new RegExp(`.{${GROUP}}`, "g"))!.join("-")
    ),
    setId,
    hashes: codes.map((code) => hash(code, setId, owner)),
  };
}

/** The stored code of `owner` that `typed` fits, or null. */
export function findRecoveryCode<
  Row extends { setId: string; codeHash: string },
>(typed: string, stored: Row[], owner: string): Row | null {
  const code = normalize(typed);
  if (code === null) return null;
  return (
    stored.find((row) =>
      timingSafeEqual(row.codeHash, hash(code, row.setId, owner))
    ) ?? null
  );
}
