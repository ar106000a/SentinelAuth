import { Context, Next } from "hono";
import { randomUUID } from "crypto";
import { traceFlowEvent } from "@sentinelauth/types";

export async function requestId(c: Context, next: Next) {
  const suppliedId = c.req.header("X-Request-ID");
  const id =
    suppliedId && /^[A-Za-z0-9._:-]{1,128}$/.test(suppliedId)
      ? suppliedId
      : randomUUID();
  c.set("requestId", id);
  c.header("X-Request-ID", id);

  if (c.req.path !== "/api/auth/login") {
    await next();
    return;
  }

  const startedAt = Date.now();
  traceFlowEvent({
    traceId: id,
    workspace: "api",
    file: "api/src/routes/auth.ts",
    fnOrRoute: "POST /api/auth/login",
    direction: "enter",
    durationMs: 0,
    metadata: { method: "POST" },
  });
  try {
    await next();
    traceFlowEvent({
      traceId: id,
      workspace: "api",
      file: "api/src/routes/auth.ts",
      fnOrRoute: "POST /api/auth/login",
      direction: c.res.status >= 400 ? "error" : "exit",
      durationMs: Date.now() - startedAt,
      metadata: { method: "POST", status: c.res.status },
    });
  } catch (error) {
    traceFlowEvent({
      traceId: id,
      workspace: "api",
      file: "api/src/routes/auth.ts",
      fnOrRoute: "POST /api/auth/login",
      direction: "error",
      durationMs: Date.now() - startedAt,
      metadata: {
        method: "POST",
        errorType: error instanceof Error ? error.name : "UnknownError",
      },
    });
    throw error;
  }
}
