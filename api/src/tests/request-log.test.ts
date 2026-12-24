import { afterEach, expect, it, vi } from "vitest";
import app from "../index";

afterEach(() => vi.restoreAllMocks());

it("keeps what comes after the ? out of the server's log", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});

  await app.request("/oauth/google/callback?code=google-code&state=abc");

  const lines = log.mock.calls.flat().join("\n");
  expect(lines).toContain("GET /oauth/google/callback");
  expect(lines).not.toMatch(/google-code|state=/);
});
