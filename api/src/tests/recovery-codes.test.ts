import { describe, expect, it } from "vitest";
import {
  findRecoveryCode,
  makeRecoveryCodes,
  RECOVERY_CODE_COUNT,
} from "../lib/recovery-codes.js";

const OWNER = "tenant:user";

function stored(owner = OWNER) {
  const { codes, setId, hashes } = makeRecoveryCodes(owner);
  const rows = hashes.map((codeHash, i) => ({
    id: String(i),
    setId,
    codeHash,
  }));
  return { codes, rows };
}

describe("recovery codes", () => {
  it("are 10 different codes of 24 easy characters", () => {
    const { codes } = makeRecoveryCodes(OWNER);
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) {
      expect(code).toMatch(
        /^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/
      );
    }
  });

  it("are stored without anything of the code itself", () => {
    const { codes, rows } = stored();
    const saved = JSON.stringify(rows).toUpperCase();
    for (const code of codes) {
      expect(saved).not.toContain(code);
      expect(saved).not.toContain(code.replaceAll("-", ""));
    }
  });

  it("are found however they are typed", () => {
    const { codes, rows } = stored();
    const code = codes[3];
    for (const typed of [
      code,
      code.toLowerCase(),
      code.replaceAll("-", ""),
      ` ${code.replaceAll("-", " ")}\n`,
      code.replaceAll("0", "O").replaceAll("1", "l"),
      code.replaceAll("0", "o").replaceAll("1", "I"),
      code.replaceAll("-", "–"),
    ]) {
      expect(findRecoveryCode(typed, rows, OWNER)?.id).toBe("3");
    }
  });

  it("don't work for another account, even with a copied row", () => {
    const { codes, rows } = stored();
    expect(findRecoveryCode(codes[0], rows, "tenant:other")).toBeNull();
  });

  it("don't work in another set of the same account", () => {
    const { codes, rows } = stored();
    const moved = rows.map((row) => ({ ...row, setId: "another-set" }));
    expect(findRecoveryCode(codes[0], moved, OWNER)).toBeNull();
  });

  it("refuse anything that isn't a whole code", () => {
    const { codes, rows } = stored();
    for (const typed of ["", codes[0].slice(0, -1), `${codes[0]}A`, "123456"]) {
      expect(findRecoveryCode(typed, rows, OWNER)).toBeNull();
    }
    expect(findRecoveryCode(codes[0], [], OWNER)).toBeNull();
  });
});
