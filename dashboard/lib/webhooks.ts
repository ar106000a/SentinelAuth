/** What happened, for the dashboard's list and the guide. */
export const WEBHOOK_EVENTS: Record<string, string> = {
  "user.created": "Someone signed up and confirmed their email.",
  "user.deleted": "You or the user deleted the account.",
  "user.blocked": "You blocked a user.",
  "user.unblocked": "You let a blocked user in again.",
  "user.frozen": "A user reported a change that wasn't theirs.",
  "user.password_changed": "A user changed or reset their password.",
  "sign_in.succeeded": "Someone signed in.",
  "sign_in.challenged":
    "The password was right, and we asked for a code as well.",
};

/**
 * The code of the guide. Run it against the API's postWebhook when you change
 * any of it.
 */
export const WEBHOOK_FILES = {
  "verify-webhook.js": `
import { createHmac, timingSafeEqual } from "node:crypto";

// Returns the event, or throws if it isn't from SentinelAuth.
// \`rawBody\` is the body as it came in, before any JSON parsing.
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
    .update(\`\${id}.\${timestamp}.\${rawBody}\`)
    .digest();

  const valid = signatures.split(" ").some((signature) => {
    const given = Buffer.from(signature.replace("v1,", ""), "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!valid) throw new Error("Wrong signature");
  return JSON.parse(rawBody);
}
`,
  "server.js": `
import express from "express";
import { verifyWebhook } from "./verify-webhook.js";

const app = express();

app.post(
  "/webhooks/sentinel",
  express.raw({ type: "application/json" }), // not express.json()
  async (req, res) => {
    let event;
    try {
      event = verifyWebhook(req.body.toString("utf8"), req.headers);
    } catch {
      return res.sendStatus(400);
    }

    // The same event can come twice. Do nothing the second time.
    const isNew = await saveEventId(req.headers["webhook-id"]);
    if (isNew && event.type === "user.created") {
      await createProfile(event.data.userId, event.data.email);
    }
    res.sendStatus(204);
  }
);
`,
};

export const WEBHOOK_EXAMPLE = `
{
  "type": "sign_in.challenged",
  "timestamp": "2027-01-20T09:00:00.000Z",
  "data": {
    "userId": "0b9f7c0e-5d0e-4c53-a0c4-8f7f0c2f3f55",
    "riskScore": 0.83,
    "reason": "risk",
    "ipAddress": "81.2.69.142",
    "userAgent": "Mozilla/5.0 …"
  }
}
`;
