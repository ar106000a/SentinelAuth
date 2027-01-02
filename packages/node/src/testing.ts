/** Shared by the tests: an app's signing key, and tokens signed with it. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

export async function signingKey(kid: string) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: "RS256" };
  return {
    jwk,
    /** An access token as the API makes them, `secondsLeft` before it expires. */
    token: (
      claims: Record<string, unknown> = {},
      secondsLeft = 900,
      issuer = "sentinelauth"
    ) => {
      const now = Math.floor(Date.now() / 1000);
      return new SignJWT({
        tenantId: "t-1",
        email: "ada@example.com",
        isVerified: true,
        sessionId: "s-1",
        ...claims,
      })
        .setProtectedHeader({ alg: "RS256", kid })
        .setSubject("u-1")
        .setIssuer(issuer)
        .setExpirationTime(now + secondsLeft)
        .sign(privateKey);
    },
  };
}

/** A server that publishes these keys. `status` can be changed on the way. */
export async function keyServer(keys: object[]) {
  const state = { status: 200, requests: 0 };
  const server = createServer((_, res) => {
    state.requests++;
    res.writeHead(state.status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ keys }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/jwks.json`,
    state,
    stop: () => new Promise((done) => server.close(done)),
  };
}
