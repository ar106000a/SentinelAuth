import { Context, Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { errorResponse } from "../utils/response";

const KB = 1024;

const tooLarge = (c: Context) =>
  errorResponse(c, "The request is too large", 413, "PAYLOAD_TOO_LARGE");

// Everything people and apps send is a few short fields.
const forms = bodyLimit({ maxSize: 64 * KB, onError: tooLarge });
// Payment events carry whole invoices.
const webhooks = bodyLimit({ maxSize: 1024 * KB, onError: tooLarge });

/** Limits how much of a request is read into memory. */
export function requestSizeLimit(c: Context, next: Next) {
  return c.req.path.startsWith("/webhooks/")
    ? webhooks(c, next)
    : forms(c, next);
}
