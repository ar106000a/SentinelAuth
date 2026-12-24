import { expect } from "vitest";
import app from "../../index.js";
import { generate } from "./totp.js";

/**
 * Turns two-factor on for a signed-in user, all steps. `headers` carry the
 * tenant's key and the user's token.
 */
export async function turnOnTwoFactor(
  headers: Record<string, string>,
  password: string
): Promise<{ secret: string; recoveryCodes: string[] }> {
  const post = async (path: string, body: object) => {
    const res = await app.fetch(
      new Request(`http://localhost/api/auth/mfa/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      })
    );
    const json = (await res.json()) as {
      data: { setupToken: string; secret: string; recoveryCodes: string[] };
    };
    // FAIL LOUD: a test must not go on without two-factor.
    expect(res.status, `${path}: ${JSON.stringify(json)}`).toBe(200);
    return json.data;
  };
  const { setupToken, secret } = await post("setup", { password });
  const code = await generate({ secret });
  const { recoveryCodes } = await post("confirm", { setupToken, code });
  await post("enable", { setupToken });
  return { secret, recoveryCodes };
}
