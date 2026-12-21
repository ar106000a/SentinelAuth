import { Hono } from "hono";
import { clientIp } from "../lib/client-ip";
import {
  handleGoogleCallback,
  startGoogleSignIn,
} from "../services/oauth.service";

/**
 * Browser navigations for Sign in with Google (not under /api: they carry no
 * Authorization header and no Origin). See services/oauth.service.ts.
 */
const oauth = new Hono();

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

oauth.get("/google/start", async (c) => {
  const location = await startGoogleSignIn({
    publishableKey: c.req.query("publishable_key"),
    returnUrl: c.req.query("redirect_uri"),
    codeChallenge: c.req.query("code_challenge"),
  });
  return redirect(location);
});

oauth.get("/google/callback", async (c) => {
  const location = await handleGoogleCallback({
    state: c.req.query("state"),
    code: c.req.query("code"),
    error: c.req.query("error"),
    ipAddress: clientIp(c),
    userAgent: c.req.header("user-agent") ?? null,
  });
  return redirect(location);
});

export default oauth;
