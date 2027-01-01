/**
 * One webhook over the wire, as Standard Webhooks has it
 * (https://www.standardwebhooks.com), so receivers can use its libraries.
 *
 * The address is the customer's choice, and our server makes the request. So it
 * only goes to a public host name on the usual HTTPS port, the addresses behind
 * the name are checked as the connection is made, and a redirect isn't followed.
 */
import { createHmac, randomBytes } from "node:crypto";
import https from "node:https";
import net from "node:net";
import { safeProbeLookup } from "../services/domain.service";

const SECRET_PREFIX = "whsec_";
const TIMEOUT_MS = 10_000;
const PRIVATE_NAMES = /(^|\.)(localhost|local|internal|lan|home\.arpa)$/;

export const newWebhookSecret = (): string =>
  SECRET_PREFIX + randomBytes(32).toString("base64");

/** The URL parser has turned odd spellings of an IP address into plain ones. */
const isPublicName = (hostname: string): boolean =>
  hostname.includes(".") &&
  net.isIP(hostname) === 0 &&
  !PRIVATE_NAMES.test(hostname);

export function isWebhookUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    isPublicName(url.hostname)
  );
}

export function signWebhook(
  secret: string,
  id: string,
  timestamp: number,
  body: string
): string {
  const key = Buffer.from(secret.slice(SECRET_PREFIX.length), "base64");
  const signature = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return `v1,${signature}`;
}

export interface WebhookResult {
  ok: boolean;
  /** Null: there was no answer. */
  status: number | null;
  /** For the customer to read. */
  error: string | null;
}

function explain(err: NodeJS.ErrnoException): string {
  const code = err.code ?? "";
  if (err.name === "TimeoutError" || err.name === "AbortError") {
    return "It didn't answer in time.";
  }
  if (code === "PROBE_BLOCKED_ADDRESS") {
    return "The host name has an address that isn't public.";
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return "The host name wasn't found.";
  }
  if (code === "ECONNREFUSED") return "The connection was refused.";
  if (/CERT|SELF_SIGNED|ISSUER|ALTNAME/.test(code)) {
    return "Its HTTPS certificate isn't valid.";
  }
  return "The connection failed.";
}

/** Never throws: whatever went wrong is in the result. */
export function postWebhook(
  url: string,
  secret: string,
  message: { id: string; body: string },
  // For tests, which have no public server.
  options: {
    lookup?: typeof safeProbeLookup;
    ca?: string;
    timeoutMs?: number;
  } = {}
): Promise<WebhookResult> {
  const { lookup = safeProbeLookup, ca, timeoutMs = TIMEOUT_MS } = options;
  const to = new URL(url);
  // Node doesn't look up an address, so the lookup wouldn't refuse it.
  if (net.isIP(to.hostname.replace(/^\[|\]$/g, "")) !== 0) {
    return Promise.resolve({
      ok: false,
      status: null,
      error: "The address must be a public host name.",
    });
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const body = Buffer.from(message.body);

  return new Promise((resolve) => {
    const request = https.request(
      to,
      {
        method: "POST",
        agent: false,
        lookup,
        ca,
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "Content-Type": "application/json",
          "Content-Length": body.length,
          "User-Agent": "SentinelAuth-Webhooks/1.0",
          "webhook-id": message.id,
          "webhook-timestamp": String(timestamp),
          "webhook-signature": signWebhook(
            secret,
            message.id,
            timestamp,
            message.body
          ),
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        // What it says doesn't matter, and could be endless.
        response.on("error", () => {});
        response.destroy();
        const ok = status >= 200 && status < 300;
        resolve({ ok, status, error: ok ? null : `It answered ${status}.` });
      }
    );
    request.on("error", (err) =>
      resolve({ ok: false, status: null, error: explain(err) })
    );
    request.end(body);
  });
}
