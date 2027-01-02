import { createHmac, timingSafeEqual } from "node:crypto";
import { SentinelAuthConfigError, WebhookSignatureError } from "./errors";
import { header, type HeadersLike } from "./tokens";

interface EventData {
  "user.created": { email: string; method: "password" | "google" };
  "user.deleted": object;
  "user.blocked": object;
  "user.unblocked": object;
  "user.frozen": object;
  "user.password_changed": object;
  "sign_in.succeeded": {
    riskScore: number | null;
    codeAsked: boolean;
    ipAddress: string | null;
    userAgent: string | null;
  };
  "sign_in.challenged": {
    riskScore: number | null;
    reason: string;
    ipAddress: string | null;
    userAgent: string | null;
  };
}

interface EventOf<Type extends string, Data> {
  /** The same when an event comes twice. */
  id: string;
  type: Type;
  /** When it happened, ISO 8601. */
  timestamp: string;
  data: Data;
}

/** Ignore types you don't know: there may be new ones. */
export type WebhookEvent =
  | {
      [Type in keyof EventData]: EventOf<
        Type,
        EventData[Type] & { userId: string }
      >;
    }[keyof EventData]
  | EventOf<"webhook.test", object>;

/** An older one may be somebody sending it a second time. */
const MAX_AGE_SECONDS = 5 * 60;

export class Webhooks {
  readonly #secrets: string | string[] | undefined;

  /** @internal */
  constructor(secrets: string | string[] | undefined) {
    this.#secrets = secrets;
  }

  /**
   * Returns the event, or throws a WebhookSignatureError if it isn't from
   * SentinelAuth. `rawBody` is the body as it came in, before any parsing.
   */
  verify(rawBody: string | Uint8Array, headers: HeadersLike): WebhookEvent {
    const keys = this.#keys();
    if (typeof rawBody !== "string" && !(rawBody instanceof Uint8Array)) {
      throw new SentinelAuthConfigError(
        "SentinelAuth: verify() needs the raw body, as text or a Buffer, not the parsed JSON. In Express, use express.raw() for this route."
      );
    }
    const body = Buffer.from(rawBody).toString("utf8");
    const id = header(headers, "webhook-id");
    const timestamp = header(headers, "webhook-timestamp");
    const signatures = header(headers, "webhook-signature");
    if (!id || !timestamp || !signatures) {
      throw new WebhookSignatureError("The webhook headers are missing.");
    }
    const age = Math.abs(Date.now() / 1000 - Number(timestamp));
    if (!(age <= MAX_AGE_SECONDS)) {
      throw new WebhookSignatureError("The webhook is too old.");
    }

    const given = signatures
      .split(" ")
      .filter((signature) => signature.startsWith("v1,"))
      .map((signature) => Buffer.from(signature.slice(3), "base64"));
    const valid = keys.some((key) => {
      const expected = createHmac("sha256", key)
        .update(`${id}.${timestamp}.${body}`)
        .digest();
      return given.some(
        (one) =>
          one.length === expected.length && timingSafeEqual(one, expected)
      );
    });
    if (!valid) throw new WebhookSignatureError("The signature is wrong.");
    return { ...(JSON.parse(body) as WebhookEvent), id };
  }

  #keys(): Buffer[] {
    const secrets = [this.#secrets ?? []].flat();
    const keys = secrets.map((secret) =>
      secret.trim().startsWith("whsec_")
        ? Buffer.from(secret.trim().slice("whsec_".length), "base64")
        : Buffer.alloc(0)
    );
    if (keys.length === 0 || keys.some((key) => key.length === 0)) {
      throw new SentinelAuthConfigError(
        "SentinelAuth: SENTINEL_WEBHOOK_SECRET is missing or doesn't start with whsec_. You got it when you added the webhook. You can also pass webhookSecret."
      );
    }
    return keys;
  }
}
