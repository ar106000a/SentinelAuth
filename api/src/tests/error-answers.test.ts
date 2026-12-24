// What people get to see when something throws.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { adminDb } from "../db/index.js";
import { tenants } from "../db/schema/index.js";
import { answerError } from "../middleware/error-handler.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

const FIRST = "error-first@sentineltest.com";
const SECOND = "error-second@sentineltest.com";

function answerWhen(fails: () => unknown) {
  const app = new Hono();
  app.onError(answerError);
  app.get("/", async (c) => {
    await fails();
    return c.text("fine");
  });
  return app.request("/");
}

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupTenants([FIRST, SECOND]);
});

describe("an error", () => {
  it("is a conflict when the database already has the value", async () => {
    await seedTenant({ adminEmail: FIRST });
    const second = await seedTenant({ adminEmail: SECOND });

    const res = await answerWhen(() =>
      adminDb
        .update(tenants)
        .set({ adminEmail: FIRST })
        .where(eq(tenants.id, second.tenant.id))
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: "CONFLICT", message: "Resource already exists" },
    });
  });

  it("doesn't show its text when it isn't one of ours", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await answerWhen(() => {
      throw Object.assign(new Error("connect to 10.0.0.5 failed"), {
        statusCode: 400,
        code: "ECONNREFUSED",
      });
    });

    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("10.0.0.5");
    expect(log).toHaveBeenCalled();
  });
});
