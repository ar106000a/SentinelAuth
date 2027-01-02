import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SentinelAuth,
  SentinelAuthConfigError,
  WebhookSignatureError,
} from "./index";

const secretOf = (text: string) =>
  `whsec_${Buffer.from(text).toString("base64")}`;
const SECRET = secretOf("the first secret of this app");
const NEXT_SECRET = secretOf("the second secret of this app");
const BODY =
  '{"type":"user.created","timestamp":"2027-01-20T09:00:00.000Z","data":{"userId":"u-1","email":"ada@example.com","method":"password"}}';

function signed(secret = SECRET, body = BODY, secondsAgo = 0) {
  const id = "msg_1";
  const timestamp = String(Math.floor(Date.now() / 1000) - secondsAgo);
  const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return {
    "webhook-id": id,
    "webhook-timestamp": timestamp,
    "webhook-signature": `v1,${signature}`,
  };
}
const app = (webhookSecret: string | string[] = SECRET) =>
  new SentinelAuth({ webhookSecret });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("webhooks.verify", () => {
  it("returns the event, with the ID that tells repeats apart", () => {
    const event = app().webhooks.verify(BODY, signed());
    expect(event).toMatchObject({ id: "msg_1", type: "user.created" });
    // Its type is known by now.
    if (event.type === "user.created") {
      expect(event.data.email).toBe("ada@example.com");
    }
  });

  it("takes a Buffer, Headers, and names in any case", () => {
    const headers = signed();
    const upper = Object.fromEntries(
      Object.entries(headers).map(([k, v]) => [k.toUpperCase(), v])
    );
    for (const from of [new Headers(headers), upper]) {
      expect(app().webhooks.verify(Buffer.from(BODY), from).id).toBe("msg_1");
    }
  });

  it("agrees with the example of the Standard Webhooks specification", () => {
    vi.useFakeTimers({ now: 1614265330 * 1000 });
    // In two parts, so that scanners don't take it for a real one.
    const secret = "whsec_" + "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
    const event = app(secret).webhooks.verify('{"test": 2432232314}', {
      "webhook-id": "msg_p5jXN8AQM9LWM0D4loKWxJek",
      "webhook-timestamp": "1614265330",
      "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
    });
    expect(event.id).toBe("msg_p5jXN8AQM9LWM0D4loKWxJek");
  });

  it("refuses what isn't from us", () => {
    const good = signed();
    const bad: Record<string, [string, Record<string, string>]> = {
      "another body": [BODY.replace("u-1", "u-2"), good],
      "another ID": [BODY, { ...good, "webhook-id": "msg_2" }],
      "another secret": [BODY, signed(NEXT_SECRET)],
      "too old": [BODY, signed(SECRET, BODY, 6 * 60)],
      "from the future": [BODY, signed(SECRET, BODY, -6 * 60)],
      "no headers": [BODY, {}],
      "no signature": [BODY, { ...good, "webhook-signature": "" }],
      "no time": [BODY, { ...good, "webhook-timestamp": "" }],
      "time that is text": [BODY, { ...good, "webhook-timestamp": "now" }],
      "another version": [
        BODY,
        {
          ...good,
          "webhook-signature": good["webhook-signature"].replace("v1,", "v2,"),
        },
      ],
    };
    for (const [what, [body, headers]] of Object.entries(bad)) {
      expect(() => app().webhooks.verify(body, headers), what).toThrow(
        WebhookSignatureError
      );
    }
  });

  it("finds the right signature among several", () => {
    const good = signed();
    const headers = {
      ...good,
      "webhook-signature": `v1,AAAA v1a,xyz ${good["webhook-signature"]}`,
    };
    expect(app().webhooks.verify(BODY, headers).id).toBe("msg_1");
  });

  it("takes two secrets while one replaces the other", () => {
    const both = app([SECRET, NEXT_SECRET]);
    expect(both.webhooks.verify(BODY, signed(SECRET)).id).toBe("msg_1");
    expect(both.webhooks.verify(BODY, signed(NEXT_SECRET)).id).toBe("msg_1");
  });

  it("explains a body that was parsed already", () => {
    expect(() =>
      app().webhooks.verify(JSON.parse(BODY) as string, signed())
    ).toThrow(/raw body/);
  });

  it("asks for the secret", () => {
    vi.stubEnv("SENTINEL_WEBHOOK_SECRET", "");
    for (const secret of [undefined, "abc", "whsec_", []]) {
      expect(() =>
        new SentinelAuth({ webhookSecret: secret }).webhooks.verify(
          BODY,
          signed()
        )
      ).toThrow(SentinelAuthConfigError);
    }
    vi.stubEnv("SENTINEL_WEBHOOK_SECRET", SECRET);
    expect(new SentinelAuth().webhooks.verify(BODY, signed()).id).toBe("msg_1");
  });
});
