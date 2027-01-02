import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import express from "express";
import fastify from "fastify";
import { Hono } from "hono";
import { SentinelAuth, SentinelAuthConfigError } from "./index";
import * as forExpress from "./express";
import * as forFastify from "./fastify";
import * as forHono from "./hono";
import { keyServer, signingKey } from "./testing";

let mine: Awaited<ReturnType<typeof signingKey>>;
let other: Awaited<ReturnType<typeof signingKey>>;
let keys: Awaited<ReturnType<typeof keyServer>>;
let sentinel: SentinelAuth;

beforeAll(async () => {
  [mine, other] = await Promise.all([signingKey("a"), signingKey("b")]);
  keys = await keyServer([mine.jwk]);
  sentinel = new SentinelAuth({ jwksUrl: keys.url });
});
afterAll(() => keys.stop());

describe("verifyToken", () => {
  it("says whose token it is", async () => {
    const token = await mine.token();
    expect(await sentinel.verifyToken(token)).toEqual({
      user: { id: "u-1", email: "ada@example.com", isVerified: true },
      sessionId: "s-1",
      token,
      expiresAt: expect.any(Number),
    });
  });

  it("refuses everything that isn't a good token of this app", async () => {
    const good = await mine.token();
    const [head, body, signature] = good.split(".");
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = `${part({ alg: "none" })}.${body}.`;
    // Signed with the public key, as if it were a shared password.
    const hs = `${part({ alg: "HS256", kid: "a" })}.${body}`;
    const confused = `${hs}.${createHmac("sha256", mine.jwk.n!).update(hs).digest("base64url")}`;
    const bad: Record<string, string> = {
      empty: "",
      "not a token": "abc",
      expired: await mine.token({}, -60),
      "another app's": await other.token(),
      "another issuer's": await mine.token({}, 900, "someone-else"),
      changed: `${head}.${part({ sub: "u-2", iss: "sentinelauth", exp: 9999999999 })}.${signature}`,
      unsigned,
      confused,
    };
    for (const [what, token] of Object.entries(bad)) {
      expect(await sentinel.verifyToken(token), what).toBeNull();
    }
  });

  it("throws when the keys can't be loaded: that isn't the user's fault", async () => {
    const broken = await keyServer([]);
    broken.state.status = 500;
    const app = new SentinelAuth({ jwksUrl: broken.url });
    await expect(app.verifyToken(await mine.token())).rejects.toThrow(/keys/);
    await broken.stop();
  });

  it("loads the keys once for many tokens", async () => {
    const before = keys.state.requests;
    const app = new SentinelAuth({ jwksUrl: keys.url });
    const token = await mine.token();
    await Promise.all([1, 2, 3].map(() => app.verifyToken(token)));
    await app.verifyToken(token);
    expect(keys.state.requests - before).toBe(1);
  });

  it("says which setting is missing", async () => {
    await expect(new SentinelAuth({}).verifyToken("x")).rejects.toThrow(
      SentinelAuthConfigError
    );
    await expect(new SentinelAuth({}).verifyToken("x")).rejects.toThrow(
      /SENTINEL_JWKS_URL/
    );
  });
});

describe("authenticate", () => {
  it("reads the header of a Fetch request, Node's headers, or a string", async () => {
    const token = await mine.token();
    const header = `Bearer ${token}`;
    const request = new Request("http://x", {
      headers: { authorization: header },
    });
    for (const from of [
      request,
      { headers: { authorization: header } },
      header,
      `bearer ${token}`,
    ]) {
      expect((await sentinel.authenticate(from))?.user.id).toBe("u-1");
    }
    for (const from of [new Request("http://x"), { headers: {} }, token, ""]) {
      expect(await sentinel.authenticate(from)).toBeNull();
    }
  });
});

/** Runs the same requests against each framework. */
const frameworks: Record<
  string,
  (app: SentinelAuth) => Promise<(headers: object) => Promise<Response>>
> = {
  express: async (app) => {
    const server = express();
    server.get("/me", forExpress.requireAuth(app), (req, res) => {
      res.json({ id: req.auth!.user.id });
    });
    const listening = server.listen(0);
    await once(listening, "listening");
    listening.unref();
    const { port } = listening.address() as AddressInfo;
    return (headers) =>
      fetch(`http://127.0.0.1:${port}/me`, { headers: { ...headers } });
  },
  fastify: async (app) => {
    const server = fastify();
    server.get(
      "/me",
      { onRequest: forFastify.requireAuth(app) },
      async (req) => ({ id: req.auth!.user.id })
    );
    return async (headers) => {
      const res = await server.inject({ url: "/me", headers: { ...headers } });
      return new Response(res.body, {
        status: res.statusCode,
        headers: res.headers as Record<string, string>,
      });
    };
  },
  hono: async (app) => {
    const server = new Hono();
    server.get("/me", forHono.requireAuth(app), (c) =>
      c.json({ id: c.get("auth").user.id })
    );
    return async (headers) =>
      server.request("/me", { headers: { ...headers } });
  },
};

describe.each(Object.keys(frameworks))("requireAuth in %s", (name) => {
  it("lets signed-in users through and nobody else", async () => {
    const get = await frameworks[name](sentinel);
    const good = await get({ authorization: `Bearer ${await mine.token()}` });
    expect(good.status).toBe(200);
    expect(await good.json()).toEqual({ id: "u-1" });

    for (const headers of [
      {},
      { authorization: "Bearer abc" },
      { authorization: `Bearer ${await mine.token({}, -60)}` },
      { authorization: `Bearer ${await other.token()}` },
    ]) {
      const res = await get(headers);
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
      expect(await res.json()).toEqual({ error: "Sign in first" });
    }
  });

  it("answers 500, not 401, when the keys can't be loaded", async () => {
    const broken = await keyServer([]);
    broken.state.status = 500;
    const get = await frameworks[name](
      new SentinelAuth({ jwksUrl: broken.url })
    );
    const res = await get({ authorization: `Bearer ${await mine.token()}` });
    expect(res.status).toBe(500);
    await broken.stop();
  });
});
