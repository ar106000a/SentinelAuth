import "./config/env"; // must be first — validates all env vars
import type { Server } from "node:http";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { Context } from "hono";
import { answerError } from "./middleware/error-handler";
import { errorResponse, successResponse } from "./utils/response";
import {
  apiPreAuthRateLimit,
  apiTenantRateLimit,
  preAuthRateLimit,
} from "./middleware/rate-limit";
import { requestId } from "./middleware/request-id";
import { requestSizeLimit } from "./middleware/request-size";
import { dashboardOriginGuard } from "./middleware/dashboard-origin";
import {
  DEFAULT_RATE_LIMIT,
  AUTH_RATE_LIMIT,
  MAINT_RATE_LIMIT,
  RISK_CHECK_RATE_LIMITS,
  RISK_FAILURE_RATE_LIMITS,
  SESSION_RATE_LIMITS,
  SIGN_IN_RATE_LIMITS,
  ApiRateLimits,
} from "./lib/rate-limiter";
import { env } from "./config/env";
import healthRoutes from "./routes/health";
import tenantRoutes from "./routes/tenants";
import dashboardRoutes from "./routes/dashboard";
import internalRoutes from "./routes/internal";
import webhookRoutes from "./routes/webhooks";
import visitRoutes from "./routes/visits";
import { tenantContext } from "./middleware/tenant-context";
import { transportContext } from "./middleware/transport-context";
import {
  isSyntacticallyValidOrigin,
  tenantOriginGuard,
} from "./middleware/tenant-origin";
import authRoutes from "./routes/auth";
import oauthRoutes from "./routes/oauth";
import riskRoutes from "./routes/risk";
import usersRoutes from "./routes/users";
import { adminPool, pool } from "./db";
import { assertRlsEnabled } from "./db/assert-rls";
import { redis } from "./lib/redis";
import { finishWork } from "./lib/shutdown";
import { startCleanupJob } from "./services/refresh-cleanup.service";
import { startRetentionJob } from "./services/data-retention.service";
import { startDomainRecheckJob } from "./services/domain-recheck.service";
import { checkoutConfig, foundingPlacesOpen } from "./services/billing.service";
import { startBillingNoticesJob } from "./services/billing-notices.service";
import {
  startWebhookJob,
  stopWebhookJob,
} from "./services/webhook-delivery.service";
import { setFlowTraceLogging } from "@sentinelauth/types";

const app = new Hono();
setFlowTraceLogging(process.env.SENTINEL_FLOW_TRACE === "1");

// Every error thrown in a middleware or route ends up here.
app.onError(answerError);

// Without what comes after the "?": Google's sign-in codes, searched emails.
app.use(
  "*",
  // eslint-disable-next-line no-console -- the request log
  logger((line) => console.log(line.replace(/\?\S*/, "")))
);
app.use("*", requestSizeLimit);

const dashboardCors = cors({
  origin: env.DASHBOARD_ORIGINS,
  allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowHeaders: [
    "Content-Type",
    "Authorization",
    "X-User-Token",
    "X-Request-ID",
  ],
  exposeHeaders: ["X-Request-ID"],
  credentials: true,
});

app.use("*", async (c, next) => {
  if (c.req.method === "OPTIONS" && c.req.path.startsWith("/api/")) {
    const origin = c.req.header("Origin");
    if (!origin || !isSyntacticallyValidOrigin(origin)) {
      return new Response(null, {
        status: 204,
        headers: { Vary: "Origin" },
      });
    }

    // Preserving X-Request-ID in Allow-Headers and X-RateLimit-* / X-Request-ID
    // in Expose-Headers from the existing CORS setup alongside Section 7.7 headers.
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        Vary: "Origin",
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers":
          "Authorization, Content-Type, X-User-Token, X-Request-ID",
        "Access-Control-Expose-Headers":
          "X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-Request-ID",
        "Access-Control-Max-Age": "600",
      },
    });
  }

  if (
    c.req.path.startsWith("/dashboard/") ||
    c.req.path.startsWith("/tenants/")
  ) {
    return dashboardCors(c, next);
  }

  return next();
});

app.use("*", requestId);

// ─── Layer 3: IP rate-limiting (pre-auth) ─────────────────────────────────────
//
// One registration per route family with NO overlapping patterns.
// /api/* picks its limits by path inside a single middleware, so that a request
// is only charged once: session upkeep, sign-in (the rest of /api/auth/*), or
// the default.
const SESSION_PATHS = new Set([
  "/api/auth/refresh",
  "/api/auth/transport-confirm",
  "/api/auth/cookie-clear",
  "/api/auth/logout",
]);

function apiRateLimits(c: Context): ApiRateLimits {
  if (SESSION_PATHS.has(c.req.path)) return SESSION_RATE_LIMITS;
  if (c.req.path.startsWith("/api/auth/")) return SIGN_IN_RATE_LIMITS;
  if (c.req.path === "/api/risk/failures") return RISK_FAILURE_RATE_LIMITS;
  if (c.req.path.startsWith("/api/risk/")) return RISK_CHECK_RATE_LIMITS;
  return { ip: DEFAULT_RATE_LIMIT, tenant: DEFAULT_RATE_LIMIT };
}

// Keep this IP limit before tenantContext: authenticating the tenant hits the
// database, so requests with invalid credentials must be throttled before they
// can exhaust database resources. It is intentionally charged separately from
// the post-auth tenant limit; the two buckets are not atomic together.
app.use("/api/*", apiPreAuthRateLimit(apiRateLimits));
app.use("/tenants/*", preAuthRateLimit(DEFAULT_RATE_LIMIT));
app.use("/dashboard/*", preAuthRateLimit(DEFAULT_RATE_LIMIT));
app.use("/health/*", preAuthRateLimit(MAINT_RATE_LIMIT));
app.use("/oauth/*", preAuthRateLimit(AUTH_RATE_LIMIT));

app.use("/dashboard/*", dashboardOriginGuard);

// ─── Tenant authentication ────────────────────────────────────────────────────
// tenantContext verifies the Bearer API key and populates c.get("tenantId").
// It only applies to /api/* — /tenants/* and /dashboard/* use their own auth.
app.use("/api/*", tenantContext);
app.use("/api/*", transportContext);
app.use("/api/*", tenantOriginGuard);

// ─── Layer 2: Tenant rate-limiting (post-auth) ────────────────────────────────
app.use("/api/*", apiTenantRateLimit(apiRateLimits));

// ─── Routes ───────────────────────────────────────────────────────────────────
app.route("/health", healthRoutes);
app.route("/tenants", tenantRoutes);
app.route("/api/auth", authRoutes);
app.route("/api/risk", riskRoutes);
app.route("/api/users", usersRoutes);
app.route("/oauth", oauthRoutes);
app.route("/dashboard", dashboardRoutes);
// Edge-only routes (Section 7.10): outside /api, so no tenantContext and no
// tenant CORS. Authenticated with X-Edge-Secret inside the route.
app.route("/internal", internalRoutes);
app.route("/webhooks", webhookRoutes);

// Public: when the free beta ends, so the pricing page follows the switch,
// and what the /pay page needs to open a Paddle checkout.
app.use("/pricing/*", preAuthRateLimit(DEFAULT_RATE_LIMIT));
app.use("/visits", preAuthRateLimit(DEFAULT_RATE_LIMIT));
app.route("/visits", visitRoutes);
app.get("/pricing/status", async (c) =>
  successResponse(c, {
    betaEndsAt: env.BETA_ENDS_AT?.toISOString() ?? null,
    foundingOpen: await foundingPlacesOpen(),
    checkout: checkoutConfig(),
  })
);

// Catch-all 404
app.notFound((c) => {
  return errorResponse(c, "Route not found", 404, "NOT_FOUND");
});

if (process.env.NODE_ENV !== "test") {
  void (async () => {
    try {
      await assertRlsEnabled();
      startCleanupJob();
      startRetentionJob();
      startDomainRecheckJob();
      startBillingNoticesJob();
      startWebhookJob();
      const server = serve({
        fetch: app.fetch,
        port: env.PORT,
      }) as Server;
      const stop = async () => {
        // docker-compose.prod.yml allows 10 seconds.
        setTimeout(() => process.exit(1), 8000);
        stopWebhookJob();
        await finishWork(server);
        await Promise.all([pool.end(), adminPool.end(), redis.quit()]);
        process.exit(0);
      };
      process.once("SIGTERM", () => void stop());
      process.once("SIGINT", () => void stop());
      console.log(`SentinelAuth API running on http://localhost:${env.PORT}`);
    } catch (error) {
      console.error("FATAL: startup security validation failed", error);
      process.exit(1);
    }
  })();
}

export default app;
