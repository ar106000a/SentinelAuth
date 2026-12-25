import type { Server } from "node:http";
import { backgroundWorkDone } from "./background";

/**
 * Takes no new requests, answers those that are under way and waits for the
 * work that goes on after an answer, such as emails.
 */
export async function finishWork(server: Server): Promise<void> {
  const closed = new Promise((resolve) => server.close(resolve));
  // Caddy keeps answered connections open for later requests: let go of them.
  const idle = setInterval(() => server.closeIdleConnections(), 50);
  await closed;
  clearInterval(idle);
  await backgroundWorkDone();
}
