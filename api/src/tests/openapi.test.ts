// api/openapi.json is what the docs show and what SDKs are written from. This
// holds it against the routes, the validators and real answers.
import { readFileSync } from "fs";
import { randomUUID } from "crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { z } from "zod";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { users } from "../db/schema/index.js";
import {
  RISK_OUTCOMES,
  riskCheckSchema,
  riskUserSchema,
} from "../validators/risk.validator.js";
import { usersQuerySchema } from "../validators/users-api.validator.js";
import { hashPassword } from "../utils/crypto.js";
import { riskApp, type RiskApp } from "./utils/risk-check.js";
import { cleanupTenants } from "./utils/seed.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
}));

/* eslint-disable @typescript-eslint/no-explicit-any -- a JSON document */
const spec: any = JSON.parse(readFileSync("openapi.json", "utf8"));

/** With every $ref filled in, and no room for fields that aren't described. */
function resolved(node: any): any {
  if (Array.isArray(node)) return node.map(resolved);
  if (node === null || typeof node !== "object") return node;
  if (node.$ref) {
    const path: string[] = node.$ref.replace("#/", "").split("/");
    return resolved(path.reduce((at, key) => at[key], spec));
  }
  const copy = Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, resolved(value)])
  );
  return copy.type === "object" && copy.properties
    ? { ...copy, additionalProperties: false }
    : copy;
}
const operation = (method: string, path: string) =>
  resolved(spec.paths[path][method.toLowerCase()]);
const bodyOf = (method: string, path: string) =>
  operation(method, path).requestBody.content["application/json"].schema;

const PASSWORD = "Correct-horse-battery-7";
let shop: RiskApp;
let userId: string;
beforeAll(async () => {
  shop = await riskApp();
  const [user] = await adminDb
    .insert(users)
    .values({
      tenantId: shop.id,
      email: "spec@example.com",
      isVerified: true,
      passwordHash: await hashPassword(PASSWORD),
    })
    .returning({ id: users.id });
  userId = user.id;
});
afterAll(() => cleanupTenants([shop.adminEmail]));

/** Calls a path of the document and checks the answer against it. */
async function call(
  method: string,
  path: string,
  {
    ids = {},
    query = "",
    body,
    key = shop.secret,
  }: {
    ids?: Record<string, string>;
    query?: string;
    body?: object;
    key?: string;
  } = {}
): Promise<{ status: number; json: any }> {
  const url = path.replace(/\{(\w+)\}/g, (_, name) => ids[name]);
  const res = await app.fetch(
    new Request(`http://localhost${url}${query}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      ...(body && { body: JSON.stringify(body) }),
    })
  );
  const described = operation(method, path).responses[res.status];
  expect(described, `${method} ${path} → ${res.status}`).toBeDefined();
  if (res.status === 204) return { status: 204, json: null };
  const json = await res.json();
  const schema = described.content["application/json"].schema;
  const checked = z.fromJSONSchema(schema).safeParse(json);
  expect(checked.error?.issues ?? [], `${method} ${path}`).toEqual([]);
  return { status: res.status, json };
}

it("has every route of the server API, and no other", () => {
  const routes = app.routes
    .filter(({ method }) => method !== "ALL")
    .filter(({ path }) => /^\/api\/(users|risk)(\/|$)/.test(path))
    .map(({ method, path }) => `${method} ${path.replace(/:(\w+)/g, "{$1}")}`);
  const described = Object.entries<object>(spec.paths).flatMap(
    ([path, methods]) =>
      Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`)
  );
  expect(described.sort()).toEqual([...new Set(routes)].sort());
});

it("names the fields that the validators know", () => {
  const fields = (schema: any) => Object.keys(schema.properties).sort();
  expect(fields(bodyOf("POST", "/api/risk/checks"))).toEqual(
    Object.keys(riskCheckSchema.shape).sort()
  );
  for (const path of ["/api/risk/failures", "/api/risk/users/delete"]) {
    expect(fields(bodyOf("POST", path))).toEqual(
      Object.keys(riskUserSchema.shape)
    );
  }
  expect(
    bodyOf("POST", "/api/risk/checks/{id}/outcome").properties.outcome.enum
  ).toEqual([...RISK_OUTCOMES]);
  expect(
    operation("GET", "/api/users")
      .parameters.map(({ name }: { name: string }) => name)
      .sort()
  ).toEqual(Object.keys(usersQuerySchema.shape).sort());
});

it("describes the answers of the users API", async () => {
  const ids = { id: userId, sessionId: randomUUID() };
  const USER = "/api/users/{id}";
  expect((await call("GET", "/api/users")).json.data.users).toHaveLength(1);
  await call("GET", "/api/users", { query: "?limit=0" });
  await call("GET", USER, { ids });
  await call("POST", `${USER}/block`, { ids });
  await call("POST", `${USER}/unblock`, { ids });
  const signIn = await app.fetch(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${shop.publishable}`,
        Origin: "https://app.example.com",
        "Content-Type": "application/json",
        "X-Forwarded-For": "203.0.113.7",
      },
      body: JSON.stringify({ email: "spec@example.com", password: PASSWORD }),
    })
  );
  expect(signIn.status).toBe(200);
  const open = await call("GET", `${USER}/sessions`, { ids });
  expect(open.json.data.sessions).toHaveLength(1);
  await call("DELETE", `${USER}/sessions`, { ids });
  await call("DELETE", `${USER}/sessions/{sessionId}`, { ids });
  await call("DELETE", USER, { ids });
  expect((await call("GET", USER, { ids })).status).toBe(404);
  await adminDb.delete(users).where(eq(users.tenantId, shop.id));
});

it("describes the answers of the risk check", async () => {
  const body = {
    userId: "user_1",
    deviceId: "q7Jw2nT0cV5xRk9B",
    ip: "1.1.1.1",
  };
  const { json } = await call("POST", "/api/risk/checks", { body });
  const OUTCOME = "/api/risk/checks/{id}/outcome";
  const ids = { id: json.data.id };
  await call("POST", OUTCOME, { ids, body: { outcome: "completed" } });
  await call("POST", OUTCOME, { ids, body: { outcome: "no" } });
  await call("POST", OUTCOME, {
    ids: { id: randomUUID() },
    body: { outcome: "completed" },
  });
  await call("POST", "/api/risk/checks", { body: {} });
  await call("POST", "/api/risk/failures", { body: { userId: "user_1" } });
  await call("POST", "/api/risk/users/delete", { body: { userId: "user_1" } });
});

it("describes the refusals", async () => {
  const wrong = await call("GET", "/api/users", { key: "sk_wrong" });
  expect(wrong.status).toBe(401);
  const publishable = await call("GET", "/api/users", {
    key: shop.publishable,
  });
  expect(publishable.status).toBe(403);
});
