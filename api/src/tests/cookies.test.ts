import { describe, expect, it } from "vitest";
import { getCookieValues, parentCookieDomain } from "../lib/cookies.js";

describe("getCookieValues", () => {
  it("returns every value for the name, in order", () => {
    expect(
      getCookieValues(
        "a=1; dashboard_session=old; b=2; dashboard_session=new",
        "dashboard_session"
      )
    ).toEqual(["old", "new"]);
  });

  it("ignores other names, empty values and a missing header", () => {
    expect(
      getCookieValues(
        "x_dashboard_session=1; dashboard_session=",
        "dashboard_session"
      )
    ).toEqual([]);
    expect(getCookieValues(undefined, "dashboard_session")).toEqual([]);
  });

  it("caps how many values it returns", () => {
    const header = Array.from({ length: 20 }, (_, i) => `s=${i}`).join("; ");
    expect(getCookieValues(header, "s")).toHaveLength(5);
  });
});

describe("parentCookieDomain", () => {
  it("finds the registrable parent of a subdomain", () => {
    expect(parentCookieDomain("dashboard.sentinelauth.org")).toBe(
      "sentinelauth.org"
    );
    expect(parentCookieDomain("app.example.co.uk:443")).toBe("example.co.uk");
  });

  it("is null for the registrable domain itself, localhost and IPs", () => {
    expect(parentCookieDomain("sentinelauth.org")).toBeNull();
    expect(parentCookieDomain("localhost:3000")).toBeNull();
    expect(parentCookieDomain("127.0.0.1")).toBeNull();
    expect(parentCookieDomain(undefined)).toBeNull();
  });
});
