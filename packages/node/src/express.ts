import type { IncomingMessage, ServerResponse } from "node:http";
import type { SentinelAuth, Session } from "./index";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express's own way
  namespace Express {
    interface Request {
      /** Who is calling. Set by requireAuth(). */
      auth?: Session;
    }
  }
}

/** Express middleware: sets `req.auth`, or answers 401. */
export const requireAuth =
  (sentinel: SentinelAuth) =>
  async (
    req: IncomingMessage & { auth?: Session },
    res: ServerResponse,
    next: (error?: unknown) => void
  ): Promise<void> => {
    let session: Session | null;
    try {
      session = await sentinel.authenticate(req);
    } catch (error) {
      return next(error);
    }
    if (session) {
      req.auth = session;
      return next();
    }
    res.writeHead(401, {
      "Content-Type": "application/json",
      "WWW-Authenticate": "Bearer",
    });
    res.end(JSON.stringify({ error: "Sign in first" }));
  };
