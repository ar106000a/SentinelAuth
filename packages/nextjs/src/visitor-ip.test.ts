import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubSettings } from "./testing";
import { visitorIp } from "./visitor-ip";

const from = (headers: Record<string, string>) =>
  visitorIp(new Headers(headers));

describe("visitorIp", () => {
  beforeEach(() => stubSettings());
  afterEach(() => vi.unstubAllEnvs());

  it("counts own proxies from the right, past whatever the visitor wrote", () => {
    vi.stubEnv("SENTINEL_VISITOR_IP", "1");
    expect(from({ "x-forwarded-for": "6.6.6.6, 203.0.113.7" })).toBe(
      "203.0.113.7"
    );
    vi.stubEnv("SENTINEL_VISITOR_IP", "2");
    expect(from({ "x-forwarded-for": "6.6.6.6, 203.0.113.7, 10.0.0.2" })).toBe(
      "203.0.113.7"
    );
  });

  it("knows no address when there are fewer entries than proxies", () => {
    vi.stubEnv("SENTINEL_VISITOR_IP", "2");
    expect(from({ "x-forwarded-for": "6.6.6.6" })).toBeNull();
    expect(from({})).toBeNull();
  });

  it("reads the header the hosting writes, and nothing else", () => {
    vi.stubEnv("SENTINEL_VISITOR_IP", "cf-connecting-ip");
    expect(
      from({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "6.6.6.6" })
    ).toBe("203.0.113.7");
    expect(from({ "x-forwarded-for": "6.6.6.6" })).toBeNull();
  });

  it("takes a list in such a header for no address", () => {
    vi.stubEnv("SENTINEL_VISITOR_IP", "cf-connecting-ip");
    expect(from({ "cf-connecting-ip": "6.6.6.6, 203.0.113.7" })).toBeNull();
  });

  it("refuses X-Forwarded-For by name: its first entry can be made up", () => {
    vi.stubEnv("SENTINEL_VISITOR_IP", "X-Forwarded-For");
    expect(() => from({ "x-forwarded-for": "6.6.6.6" })).toThrow(
      /number of proxies/
    );
  });

  it("uses Vercel's own header on Vercel without a setting", () => {
    stubSettings({ SENTINEL_VISITOR_IP: "", VERCEL: "1" });
    expect(
      from({
        "x-vercel-forwarded-for": "203.0.113.7",
        "x-forwarded-for": "6.6.6.6",
      })
    ).toBe("203.0.113.7");
  });

  it("asks for the setting when Cloudflare is in front of Vercel", () => {
    stubSettings({ SENTINEL_VISITOR_IP: "", VERCEL: "1" });
    expect(() =>
      from({
        "x-vercel-forwarded-for": "172.64.0.1",
        "cf-connecting-ip": "203.0.113.7",
      })
    ).toThrow(/SENTINEL_VISITOR_IP/);
  });

  it("stops in production when nobody said which header is true", () => {
    stubSettings({ SENTINEL_VISITOR_IP: "" });
    expect(() => from({ "x-forwarded-for": "6.6.6.6" })).toThrow(
      /SENTINEL_VISITOR_IP/
    );
  });

  it("goes without an address in development, and when told to", () => {
    stubSettings({ SENTINEL_VISITOR_IP: "", NODE_ENV: "development" });
    expect(from({ "x-forwarded-for": "6.6.6.6" })).toBeNull();
    stubSettings({ SENTINEL_VISITOR_IP: "none" });
    expect(from({ "x-forwarded-for": "6.6.6.6" })).toBeNull();
  });
});
