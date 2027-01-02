import { requireAuth } from "@sentinelauth/node/fastify";
import Fastify from "fastify";
import { sentinel } from "./sentinel.js";

const app = Fastify();

app.get("/me", { onRequest: requireAuth(sentinel) }, async (request) => {
  return { id: request.auth.user.id, email: request.auth.user.email };
});

await app.listen({ port: 3000 });
