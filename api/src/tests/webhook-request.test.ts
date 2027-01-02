/** What goes over the wire: the signature, and where we refuse to connect. */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  isWebhookUrl,
  newWebhookSecret,
  postWebhook,
  signWebhook,
} from "../lib/webhook-request.js";

const toLocalhost = ((_host: string, options: { all?: boolean }, done: any) =>
  options.all
    ? done(null, [{ address: "127.0.0.1", family: 4 }])
    : done(null, "127.0.0.1", 4)) as never;

let server: Server;
let ca: string;
let url: string;
let answer: (path: string) => { status: number; headers?: object } | null;
const received: { headers: IncomingHttpHeaders; body: string }[] = [];

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "webhook-test-"));
  const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
  execFileSync(
    "openssl",
    // prettier-ignore
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=hooks.example.com",
     "-addext", "subjectAltName=DNS:hooks.example.com", "-keyout", key, "-out", cert],
    { stdio: "ignore" }
  );
  ca = readFileSync(cert, "utf8");
  server = createServer({ key: readFileSync(key), cert: ca }, (req, res) => {
    let body = "";
    req.on("data", (part) => (body += part));
    req.on("end", () => {
      received.push({ headers: req.headers, body });
      const reply = answer(req.url!);
      if (!reply) return; // never answers
      res.writeHead(reply.status, { ...reply.headers }).end("ok");
    });
  });
  rmSync(dir, { recursive: true });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `https://hooks.example.com:${(server.address() as AddressInfo).port}/in?a=1`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe("signing a webhook", () => {
  it("follows Standard Webhooks", () => {
    // The example of the specification's own reference libraries.
    const signature = signWebhook(
      // In two parts, so that scanners don't take it for a real one.
      "whsec_" + "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
      "msg_p5jXN8AQM9LWM0D4loKWxJek",
      1614265330,
      '{"test": 2432232314}'
    );
    expect(signature).toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
  });

  it("makes a different secret each time, long enough to be one", () => {
    const [a, b] = [newWebhookSecret(), newWebhookSecret()];
    expect(a).not.toBe(b);
    expect(Buffer.from(a.slice("whsec_".length), "base64")).toHaveLength(32);
  });
});

describe("sending a webhook", () => {
  const message = { id: "msg-1", body: '{"type":"user.created"}' };
  const secret = newWebhookSecret();
  const send = (to = url, timeoutMs = 3000) =>
    postWebhook(to, secret, message, { lookup: toLocalhost, ca, timeoutMs });

  it("posts the body with a signature the receiver can check", async () => {
    answer = () => ({ status: 204 });
    expect(await send()).toEqual({ ok: true, status: 204, error: null });

    const { headers, body } = received.at(-1)!;
    expect(body).toBe(message.body);
    expect(headers["content-type"]).toBe("application/json");
    expect(headers["webhook-id"]).toBe(message.id);
    const timestamp = headers["webhook-timestamp"] as string;
    expect(Math.abs(Number(timestamp) - Date.now() / 1000)).toBeLessThan(5);
    const expected = createHmac(
      "sha256",
      Buffer.from(secret.slice("whsec_".length), "base64")
    )
      .update(`${message.id}.${timestamp}.${body}`)
      .digest("base64");
    expect(headers["webhook-signature"]).toBe(`v1,${expected}`);
  });

  it("counts anything but a 2xx as failed, and doesn't follow redirects", async () => {
    answer = () => ({ status: 500 });
    expect(await send()).toMatchObject({ ok: false, status: 500 });

    const before = received.length;
    answer = () => ({ status: 302, headers: { Location: url } });
    expect(await send()).toMatchObject({ ok: false, status: 302 });
    expect(received).toHaveLength(before + 1);
  });

  it("gives up on a server that doesn't answer", async () => {
    answer = () => null;
    const result = await send(url, 150);
    expect(result).toMatchObject({ ok: false, status: null });
    expect(result.error).toMatch(/didn't answer/);
  });

  it("refuses a certificate it can't trust", async () => {
    const result = await postWebhook(url, secret, message, {
      lookup: toLocalhost,
      timeoutMs: 3000,
    });
    expect(result).toMatchObject({ ok: false, status: null });
    expect(result.error).toMatch(/certificate/);
  });

  it("doesn't connect to an address that isn't public", async () => {
    answer = () => ({ status: 200 });
    const before = received.length;
    const port = new URL(url).port;
    for (const to of [
      `https://localhost:${port}/`,
      `https://127.0.0.1:${port}/`,
    ]) {
      const result = await postWebhook(to, secret, message, { ca });
      expect(result).toMatchObject({ ok: false, status: null });
      expect(result.error).toMatch(/public/);
    }
    expect(received).toHaveLength(before);
  });
});

describe("the URL of a webhook", () => {
  it.each([
    "https://example.com/hooks",
    "https://api.example.com/hooks?source=sentinel",
  ])("accepts %s", (good) => expect(isWebhookUrl(good)).toBe(true));

  it.each([
    "http://example.com/hooks",
    "https://example.com:8443/hooks",
    "https://user:pass@example.com/hooks",
    "https://localhost/hooks",
    "https://api.localhost/hooks",
    "https://printer.local/hooks",
    "https://metadata.google.internal/",
    "https://127.0.0.1/hooks",
    "https://2130706433/hooks",
    "https://0x7f.1/hooks",
    "https://8.8.8.8/hooks",
    "https://[::1]/hooks",
    "https://[::ffff:10.0.0.1]/hooks",
    "ftp://example.com",
    "example.com/hooks",
    "",
  ])("refuses %s", (bad) => expect(isWebhookUrl(bad)).toBe(false));
});
