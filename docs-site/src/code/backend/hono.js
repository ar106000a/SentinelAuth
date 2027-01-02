import { serve } from "@hono/node-server";
import { requireAuth } from "@sentinelauth/node/hono";
import { Hono } from "hono";
import { sentinel } from "./sentinel.js";

const app = new Hono();

app.get("/me", requireAuth(sentinel), (c) => {
  const { user } = c.get("auth");
  return c.json({ id: user.id, email: user.email });
});

serve({ fetch: app.fetch, port: 3000 });
