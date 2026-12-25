import { once } from "node:events";
import { Agent, createServer, get, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, it } from "vitest";
import { inBackground } from "../lib/background";
import { finishWork } from "../lib/shutdown";

it("answers what is under way and sends the last emails, then takes nothing new", async () => {
  const order: string[] = [];
  const server = createServer(async (_req, res) => {
    await sleep(100);
    inBackground("email", async () => {
      await sleep(100);
      order.push("email sent");
    });
    order.push("answered");
    res.end();
  });
  await once(server.listen(0), "listening");
  // As Caddy does: the connection stays open for the next request.
  const request = get({
    port: (server.address() as AddressInfo).port,
    agent: new Agent({ keepAlive: true }),
  });
  const answer = once(request, "response") as Promise<[IncomingMessage]>;
  await once(server, "request");

  const started = Date.now();
  await finishWork(server);

  expect(order).toEqual(["answered", "email sent"]);
  expect((await answer)[0].statusCode).toBe(200);
  expect(server.listening).toBe(false);
  expect(Date.now() - started).toBeLessThan(1000);
});
