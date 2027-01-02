import type { FastifyReply, FastifyRequest } from "fastify";
import type { SentinelAuth, Session } from "./index";

declare module "fastify" {
  interface FastifyRequest {
    /** Who is calling. Set by requireAuth(). */
    auth?: Session;
  }
}

/** A Fastify `onRequest` hook: sets `request.auth`, or answers 401. */
export const requireAuth =
  (sentinel: SentinelAuth) =>
  async (request: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
    const session = await sentinel.authenticate(request);
    if (session) {
      request.auth = session;
      return;
    }
    return reply
      .code(401)
      .header("WWW-Authenticate", "Bearer")
      .send({ error: "Sign in first" });
  };
