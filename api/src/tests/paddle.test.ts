// Paddle checkout and webhooks. Paddle itself is never called.
import { createHmac, randomUUID } from "crypto";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq } from "drizzle-orm";
import app from "../index.js";
import { env } from "../config/env.js";
import { adminDb } from "../db/index.js";
import { tenants } from "../db/schema/index.js";
import {
  createPortalLink,
  createProCheckout,
} from "../services/paddle.service.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

const SECRET = "pdl_ntfset_test";
const PRICE = "pri_pro";
const DAY = 24 * 60 * 60 * 1000;
const emails: string[] = [];
const T0 = Date.now() - 60 * 60 * 1000;
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

async function makeTenant(values: Partial<typeof tenants.$inferInsert> = {}) {
  const adminEmail = `paddle-${randomUUID()}@test.com`;
  emails.push(adminEmail);
  const { tenant } = await seedTenant({ adminEmail });
  await adminDb
    .update(tenants)
    .set({ limitsStartAt: new Date(Date.now() - DAY), ...values })
    .where(eq(tenants.id, tenant.id));
  return tenant.id;
}
const row = async (id: string) =>
  (await adminDb.select().from(tenants).where(eq(tenants.id, id)))[0];

function subscription(
  tenantId: string | null,
  minutes: number,
  data: Record<string, unknown> = {}
) {
  return {
    event_id: `evt_${randomUUID()}`,
    event_type: "subscription.updated",
    occurred_at: at(minutes),
    data: {
      id: `sub_${tenantId}`,
      status: "active",
      customer_id: "ctm_1",
      custom_data: tenantId ? { tenant_id: tenantId } : null,
      items: [{ price: { id: PRICE }, quantity: 1 }],
      next_billed_at: "2027-05-01T00:00:00Z",
      scheduled_change: null,
      ...data,
    },
  };
}

function sign(body: string, ts = Math.floor(Date.now() / 1000), key = SECRET) {
  const h1 = createHmac("sha256", key).update(`${ts}:${body}`).digest("hex");
  return `ts=${ts};h1=${h1}`;
}
async function deliver(event: unknown, signature?: string) {
  const body = JSON.stringify(event);
  return app.request("/webhooks/paddle", {
    method: "POST",
    headers: { "Paddle-Signature": signature ?? sign(body) },
    body,
  });
}

const fetchMock = vi.fn();
beforeEach(() => {
  Object.assign(env, {
    BETA_ENDS_AT: new Date(Date.now() - 2 * DAY),
    PADDLE_API_KEY: "pdl_sdbx_apikey_test",
    PADDLE_WEBHOOK_SECRET: SECRET,
    PADDLE_CLIENT_TOKEN: "test_token",
    PADDLE_PRO_PRICE_ID: PRICE,
    PADDLE_FOUNDING_DISCOUNT_ID: "dsc_founding",
    PADDLE_EXTRA_EMAILS_PRICE_ID: "pri_extra",
  });
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const k of [
    "BETA_ENDS_AT",
    "PADDLE_API_KEY",
    "PADDLE_WEBHOOK_SECRET",
    "PADDLE_CLIENT_TOKEN",
    "PADDLE_PRO_PRICE_ID",
    "PADDLE_FOUNDING_DISCOUNT_ID",
    "PADDLE_EXTRA_EMAILS_PRICE_ID",
  ] as const) {
    delete env[k];
  }
});
afterAll(() => cleanupTenants(emails));

describe("webhook signature", () => {
  it("rejects missing, wrong, altered and old signatures", async () => {
    const id = await makeTenant();
    const event = subscription(id, 0);
    const body = JSON.stringify(event);
    const old = Math.floor(Date.now() / 1000) - 600;
    for (const signature of [
      "",
      "ts=1;h1=00",
      sign(body, undefined, "wrong"),
      sign(body + " "),
      sign(body, old),
    ]) {
      expect((await deliver(event, signature)).status).toBe(401);
    }
    expect((await row(id)).plan).toBe("free");
  });

  it("accepts either signature while the secret is rotated", async () => {
    const id = await makeTenant();
    const event = subscription(id, 0);
    const good = sign(JSON.stringify(event));
    const [ts, h1] = good.split(";");
    const res = await deliver(event, `${ts};h1=${"0".repeat(64)};${h1}`);
    expect(res.status).toBe(200);
  });

  it("rejects everything when Paddle isn't set up", async () => {
    const id = await makeTenant();
    delete env.PADDLE_WEBHOOK_SECRET;
    const event = subscription(id, 0);
    const body = JSON.stringify(event);
    expect((await deliver(event, sign(body, undefined, ""))).status).toBe(401);
  });
});

describe("subscription events", () => {
  it("turn Pro on, show the coming end, and return to Free", async () => {
    const id = await makeTenant({ founding: true });
    await deliver(subscription(id, 0));
    expect(await row(id)).toMatchObject({
      plan: "pro",
      planSource: "paddle",
      paddleCustomerId: "ctm_1",
      foundingDiscountUsedAt: expect.any(Date),
    });

    await deliver(
      subscription(id, 5, {
        scheduled_change: {
          action: "cancel",
          effective_at: "2027-05-01T00:00:00Z",
        },
      })
    );
    let t = await row(id);
    expect(t.plan).toBe("pro");
    expect(t.planEndsAt).toEqual(new Date("2027-05-01T00:00:00Z"));

    await deliver(subscription(id, 10, { status: "canceled" }));
    t = await row(id);
    expect(t).toMatchObject({ plan: "free", planEndsAt: null });
  });

  it("keep Pro while a failed payment is retried", async () => {
    const id = await makeTenant();
    await deliver(subscription(id, 0, { status: "past_due" }));
    expect((await row(id)).plan).toBe("pro");
  });

  it("ignore an older event that arrives late", async () => {
    const id = await makeTenant();
    await deliver(subscription(id, 0));
    await deliver(subscription(id, 10, { status: "canceled" }));
    expect((await deliver(subscription(id, 5))).status).toBe(200);
    expect((await row(id)).plan).toBe("free");
  });

  it("keep Pro when an old subscription's cancel arrives late", async () => {
    const id = await makeTenant();
    await deliver(subscription(id, 0));
    await deliver(subscription(id, 10, { status: "canceled" }));
    await deliver(subscription(id, 20, { id: "sub_new_" + id }));
    await deliver(subscription(id, 30, { status: "canceled" }));
    expect(await row(id)).toMatchObject({
      plan: "pro",
      paddleSubscriptionId: "sub_new_" + id,
    });
  });

  it("leave Pro given by hand in place", async () => {
    const id = await makeTenant({ plan: "pro", planSource: "manual" });
    await deliver(subscription(id, 0, { status: "canceled" }));
    expect((await row(id)).plan).toBe("pro");
  });

  it("never replace a Custom plan", async () => {
    const id = await makeTenant({ plan: "custom", planSource: "manual" });
    await deliver(subscription(id, 0));
    await deliver(subscription(id, 10, { status: "canceled" }));
    expect(await row(id)).toMatchObject({
      plan: "custom",
      planSource: "manual",
    });
  });

  it("turn extra emails off when the subscription ends", async () => {
    const id = await makeTenant({ extraEmailsCapUsd: 25 });
    await deliver(subscription(id, 0));
    expect((await row(id)).extraEmailsCapUsd).toBe(25);
    await deliver(subscription(id, 10, { status: "canceled" }));
    expect((await row(id)).extraEmailsCapUsd).toBeNull();
  });

  it("ignore other products and unknown tenants", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = await makeTenant();
    await deliver(subscription(id, 0, { items: [{ price: { id: "pri_x" } }] }));
    expect((await row(id)).plan).toBe("free");
    expect((await deliver(subscription(randomUUID(), 0))).status).toBe(200);
  });
});

describe("checkout", () => {
  const paddleReturns = (data: unknown) =>
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data }), { status: 201 })
    );

  it("charges a founding app the discounted price, once", async () => {
    paddleReturns({ id: "txn_1" });
    const id = await makeTenant({ founding: true });
    expect(await createProCheckout(id)).toEqual({ transactionId: "txn_1" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://sandbox-api.paddle.com/transactions");
    expect(JSON.parse(init.body)).toEqual({
      items: [{ price_id: PRICE, quantity: 1 }],
      custom_data: { tenant_id: id },
      discount_id: "dsc_founding",
    });

    paddleReturns({ id: "txn_2" });
    const used = await makeTenant({
      founding: true,
      foundingDiscountUsedAt: new Date(),
    });
    await createProCheckout(used);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).not.toHaveProperty(
      "discount_id"
    );
  });

  it("is refused before limits start, and for Pro apps", async () => {
    const early = await makeTenant({
      limitsStartAt: new Date(Date.now() + 10 * DAY),
    });
    await expect(createProCheckout(early)).rejects.toMatchObject({
      code: "BETA_STILL_FREE",
    });
    const pro = await makeTenant({ plan: "pro" });
    await expect(createProCheckout(pro)).rejects.toMatchObject({
      code: "ALREADY_PRO",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a Paddle failure without its details", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "forbidden" } }), {
        status: 403,
      })
    );
    await expect(createProCheckout(await makeTenant())).rejects.toMatchObject({
      statusCode: 502,
      code: "PAYMENT_PROVIDER_ERROR",
    });
  });

  it("links to the customer portal", async () => {
    paddleReturns({ urls: { general: { overview: "https://portal" } } });
    const id = await makeTenant();
    await expect(createPortalLink(id)).rejects.toMatchObject({
      statusCode: 404,
    });
    await deliver(subscription(id, 0));
    expect(await createPortalLink(id)).toEqual({ url: "https://portal" });
  });
});

it("needs a dashboard session for billing", async () => {
  expect((await app.request("/dashboard/billing")).status).toBe(401);
  const res = await app.request("/dashboard/billing/checkout", {
    method: "POST",
  });
  expect(res.status).toBe(401);
  const extra = await app.request("/dashboard/billing/extra-emails", {
    method: "PUT",
    body: JSON.stringify({ capUsd: 5 }),
  });
  expect(extra.status).toBe(401);
});
