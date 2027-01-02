/** The webhook guide in the docs: the code people copy, and its list of events. */
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newWebhookSecret, signWebhook } from "../lib/webhook-request.js";
import { WEBHOOK_EVENTS } from "../services/webhook-events.service.js";

const ROOT = path.resolve(__dirname, "../../..");
const EVENTS = path.join(ROOT, "dashboard/lib/webhooks.ts");
const CODE = path.join(ROOT, "docs-site/src/code/webhooks/verify-webhook.js");
const secret = newWebhookSecret();
const body = '{"type":"user.created","data":{"email":"zoë@example.com"}}';
let guide: { WEBHOOK_EVENTS: Record<string, string> };
let verifyWebhook: (body: string, headers: Record<string, string>) => unknown;
let dir: string;

beforeAll(async () => {
  guide = await import(pathToFileURL(EVENTS).href);
  dir = mkdtempSync(path.join(tmpdir(), "webhook-guide-"));
  const file = path.join(dir, "verify-webhook.mjs");
  copyFileSync(CODE, file);
  ({ verifyWebhook } = await import(pathToFileURL(file).href));
  process.env.SENTINEL_WEBHOOK_SECRET = secret;
});
afterAll(() => {
  delete process.env.SENTINEL_WEBHOOK_SECRET;
  rmSync(dir, { recursive: true });
});

const headers = (age = 0, key = secret) => {
  const timestamp = Math.floor(Date.now() / 1000) - age;
  return {
    "webhook-id": "msg-1",
    "webhook-timestamp": String(timestamp),
    "webhook-signature": signWebhook(key, "msg-1", timestamp, body),
  };
};

describe("the webhook guide", () => {
  it("explains every event there is", () => {
    expect(Object.keys(guide.WEBHOOK_EVENTS)).toEqual([...WEBHOOK_EVENTS]);
  });

  it("has code that accepts what we send", () => {
    expect(verifyWebhook(body, headers())).toEqual(JSON.parse(body));
    const two = headers();
    two["webhook-signature"] = `v1,AAAA ${two["webhook-signature"]}`;
    expect(verifyWebhook(body, two)).toEqual(JSON.parse(body));
  });

  it("has code that refuses everything else", () => {
    expect(() =>
      verifyWebhook(body.replace("zoë", "eve"), headers())
    ).toThrow();
    expect(() => verifyWebhook(body, headers(0, newWebhookSecret()))).toThrow();
    expect(() => verifyWebhook(body, headers(600))).toThrow("Too old");
    expect(() => verifyWebhook(body, {})).toThrow();
  });
});
