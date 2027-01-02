import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SentinelAuth,
  SentinelAuthConfigError,
  SentinelAuthError,
  type User,
} from "./index";

const ID = "0b9f7c0e-5d0e-4c53-a0c4-8f7f0c2f3f55";
const SESSION = "3f0c1f0e-7a53-4f0e-9d55-0d3c1a1b8c11";
const SIGN_IN = { userId: "42", deviceId: "q7Jw2nT0cV5xRk9B", ip: "1.1.1.1" };

let fetched: ReturnType<typeof vi.fn<typeof fetch>>;
const answer = (data: unknown, status = 200, headers = {}) =>
  new Response(
    status === 204
      ? null
      : JSON.stringify(
          status < 400
            ? { success: true, data }
            : { success: false, error: data }
        ),
    { status, headers }
  );
const app = (more = {}) =>
  new SentinelAuth({ secretKey: "sk_test", fetch: fetched, ...more });
const sent = (n = 0) => {
  const [url, init] = fetched.mock.calls[n];
  return {
    call: `${init!.method} ${new URL(String(url)).pathname}`,
    search: new URL(String(url)).search,
    headers: new Headers(init!.headers),
    body: init!.body ? JSON.parse(String(init!.body)) : undefined,
  };
};

beforeEach(() => {
  fetched = vi.fn<typeof fetch>(async () => answer({}));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("calls every operation of the server API", async () => {
  const spec = JSON.parse(
    readFileSync(new URL("../../../api/openapi.json", import.meta.url), "utf8")
  ) as { paths: Record<string, Record<string, unknown>> };
  const { users, risk } = app();
  await users.list();
  await users.get(ID);
  await users.delete(ID);
  await users.block(ID);
  await users.unblock(ID);
  await users.listSessions(ID);
  await users.endSession(ID, SESSION);
  await users.endAllSessions(ID);
  await risk.check(SIGN_IN);
  await risk.reportOutcome(ID, "completed");
  await risk.reportFailure("42");
  await risk.deleteUser("42");

  const operations = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`)
  );
  const called = fetched.mock.calls.map((_, n) => {
    const { call } = sent(n);
    return call
      .replace(`sessions/${SESSION}`, "sessions/{sessionId}")
      .replace(ID, "{id}");
  });
  expect(called.sort()).toEqual(operations.sort());
});

describe("users", () => {
  it("sends the secret key, and the filters as a query", async () => {
    fetched.mockResolvedValue(answer({ users: [], nextCursor: null }));
    await app().users.list({ email: "a+b@example.com", limit: 5 });
    expect(sent().search).toBe("?email=a%2Bb%40example.com&limit=5");
    expect(sent().headers.get("authorization")).toBe("Bearer sk_test");
    expect(sent().headers.get("user-agent")).toMatch(/^sentinelauth-node\/\d/);
  });

  it("goes through all pages", async () => {
    const user = (id: string) => ({ id }) as User;
    fetched
      .mockResolvedValueOnce(
        answer({ users: [user("1"), user("2")], nextCursor: "next" })
      )
      .mockResolvedValueOnce(answer({ users: [user("3")], nextCursor: null }));
    const seen: string[] = [];
    for await (const { id } of app().users.all()) seen.push(id);
    expect(seen).toEqual(["1", "2", "3"]);
    expect(sent(1).search).toContain("cursor=next");
  });

  it("finds one by email, or null", async () => {
    fetched.mockResolvedValueOnce(
      answer({ users: [{ id: ID }], nextCursor: null })
    );
    expect(await app().users.findByEmail("a@b.c")).toEqual({ id: ID });
    fetched.mockResolvedValueOnce(answer({ users: [], nextCursor: null }));
    expect(await app().users.findByEmail("a@b.c")).toBeNull();
  });

  it("never sends an ID that could change the address", async () => {
    for (const id of ["", ".", "..", "../risk/failures", "a/b", "?x"]) {
      await expect(app().users.delete(id), id).rejects.toMatchObject({
        status: 404,
        code: "NOT_FOUND",
      });
      await expect(app().users.endSession(ID, id), id).rejects.toThrow();
    }
    expect(fetched).not.toHaveBeenCalled();
  });

  it("throws what the API says", async () => {
    fetched.mockResolvedValue(
      answer({ message: "Too many", code: "RATE_LIMITED" }, 429, {
        "Retry-After": "7",
      })
    );
    const error = await app()
      .users.block(ID)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SentinelAuthError);
    expect(error).toMatchObject({
      message: "Too many",
      code: "RATE_LIMITED",
      status: 429,
      retryAfter: 7,
    });
  });

  it("understands an answer that isn't ours, such as a proxy's page", async () => {
    fetched.mockResolvedValue(new Response("<html>", { status: 502 }));
    await expect(app().users.block(ID)).rejects.toMatchObject({
      status: 502,
      code: "UNEXPECTED_ANSWER",
    });
  });

  it("reads again after a lost connection, but doesn't delete again", async () => {
    fetched.mockRejectedValueOnce(new TypeError("fetch failed"));
    await app().users.get(ID);
    expect(fetched).toHaveBeenCalledTimes(2);

    fetched.mockClear();
    fetched.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(app().users.delete(ID)).rejects.toMatchObject({
      code: "NO_CONNECTION",
      status: 0,
    });
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("gives up on a server that doesn't answer", async () => {
    fetched.mockImplementation(
      (_, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () =>
            reject(init!.signal!.reason)
          );
        })
    );
    await expect(app({ timeoutMs: 20 }).users.block(ID)).rejects.toMatchObject({
      code: "NO_CONNECTION",
    });
  });
});

describe("the secret key", () => {
  it("comes from the environment when it isn't given", async () => {
    vi.stubEnv("SENTINEL_SECRET_KEY", " sk_env ");
    vi.stubEnv("SENTINEL_API_URL", "https://api.example.com/");
    await new SentinelAuth({ fetch: fetched }).users.get(ID);
    expect(String(fetched.mock.calls[0][0])).toBe(
      `https://api.example.com/api/users/${ID}`
    );
    expect(sent().headers.get("authorization")).toBe("Bearer sk_env");
  });

  it("is asked for when it is missing or the wrong one", async () => {
    vi.stubEnv("SENTINEL_SECRET_KEY", "");
    for (const secretKey of [undefined, "pk_test"]) {
      await expect(app({ secretKey }).users.get(ID)).rejects.toThrow(
        SentinelAuthConfigError
      );
    }
  });

  it("isn't printed with the object", () => {
    const text = JSON.stringify(app({ webhookSecret: "whsec_c2VjcmV0" }));
    expect(text).not.toMatch(/sk_test|whsec/);
  });
});

describe("risk", () => {
  it("never stands in the way of a sign-in", async () => {
    const onRiskError = vi.fn();
    const risk = app({ onRiskError }).risk;
    fetched.mockRejectedValue(new TypeError("fetch failed"));
    expect(await risk.check(SIGN_IN)).toBeNull();
    fetched.mockResolvedValue(answer({ message: "No", code: "X" }, 401));
    expect(await risk.check(SIGN_IN)).toBeNull();
    await risk.reportOutcome(ID, "completed");
    await risk.reportFailure("42");
    expect(
      await new SentinelAuth({ onRiskError }).risk.check(SIGN_IN)
    ).toBeNull();
    expect(onRiskError).toHaveBeenCalledTimes(5);
  });

  it("says so in the log when nobody listens", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetched.mockResolvedValue(answer({ message: "Invalid API key" }, 401));
    await app().risk.check(SIGN_IN);
    expect(log.mock.calls.flat().join(" ")).toContain("Invalid API key");
  });

  it("asks twice with the same key, so that it counts once", async () => {
    fetched.mockRejectedValueOnce(new TypeError("fetch failed"));
    await app().risk.check(SIGN_IN);
    const keys = [0, 1].map((n) => sent(n).headers.get("idempotency-key"));
    expect(keys[0]).toMatch(/.{16,}/);
    expect(keys[1]).toBe(keys[0]);
    expect(sent().body).toEqual(SIGN_IN);
  });

  it("does nothing for a check without an ID", async () => {
    await app().risk.reportOutcome(null, "completed");
    await app().risk.reportOutcome(undefined, "completed");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("throws when a user couldn't be forgotten, because the law asks for that", async () => {
    fetched.mockResolvedValue(answer({ message: "No", code: "X" }, 500));
    await expect(app().risk.deleteUser("42")).rejects.toThrow("No");
  });
});
