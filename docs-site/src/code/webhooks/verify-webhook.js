import { createHmac, timingSafeEqual } from "node:crypto";

// Returns the event, or throws if it isn't from SentinelAuth.
// `rawBody` is the body as it came in, before any JSON parsing.
export function verifyWebhook(rawBody, headers) {
  const id = headers["webhook-id"];
  const timestamp = headers["webhook-timestamp"];
  const signatures = headers["webhook-signature"] ?? "";

  // An old one may be somebody sending it a second time.
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!(age < 5 * 60)) throw new Error("Too old");

  const secret = process.env.SENTINEL_WEBHOOK_SECRET; // whsec_…
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const expected = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest();

  const valid = signatures.split(" ").some((signature) => {
    const given = Buffer.from(signature.replace("v1,", ""), "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!valid) throw new Error("Wrong signature");
  return JSON.parse(rawBody);
}
