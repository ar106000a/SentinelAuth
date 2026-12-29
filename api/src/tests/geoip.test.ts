import { describe, it, expect } from "vitest";
import { lookupIp, onlySameCountryKnown } from "../lib/geoip.js";

describe("GeoIP lookup", () => {
  it("returns null for 'unknown' placeholder", () => {
    expect(lookupIp("unknown")).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(lookupIp("")).toBeNull();
  });

  it("returns null for localhost", () => {
    expect(lookupIp("127.0.0.1")).toBeNull();
  });

  it("resolves a known public IP to coordinates", () => {
    // Google DNS — well-known, stable, geolocates to US
    const result = lookupIp("8.8.8.8");
    expect(result).not.toBeNull();
    expect(typeof result?.lat).toBe("number");
    expect(typeof result?.lng).toBe("number");
    expect(result?.country).toBe("US");
  });

  it("extracts first IP from x-forwarded-for chain", () => {
    const result = lookupIp("8.8.8.8, 10.0.0.1, 10.0.0.2");
    expect(result).not.toBeNull();
    expect(result?.country).toBe("US");
  });

  it("handles IP with surrounding whitespace in chain", () => {
    const result = lookupIp("8.8.8.8 , 10.0.0.1");
    expect(result).not.toBeNull();
  });

  it("returns valid lat/lng ranges", () => {
    const result = lookupIp("8.8.8.8");
    expect(result?.lat).toBeGreaterThanOrEqual(-90);
    expect(result?.lat).toBeLessThanOrEqual(90);
    expect(result?.lng).toBeGreaterThanOrEqual(-180);
    expect(result?.lng).toBeLessThanOrEqual(180);
  });
});

describe("Two addresses of which only the country is known", () => {
  const RAWALPINDI = "39.32.0.1";
  const LAHORE = "119.160.100.1";
  const SOMEWHERE_IN_PAKISTAN = "182.176.0.1";
  const SOMEWHERE_IN_THE_US = "8.8.8.8";

  it("uses addresses that the data still places like this", () => {
    expect(lookupIp(RAWALPINDI)).toMatchObject({ country: "PK" });
    expect(lookupIp(RAWALPINDI)?.city).toBeTruthy();
    expect(lookupIp(LAHORE)?.city).toBe("Lahore");
    expect(lookupIp(SOMEWHERE_IN_PAKISTAN)).toMatchObject({
      country: "PK",
      city: null,
    });
    expect(lookupIp(SOMEWHERE_IN_THE_US)).toMatchObject({
      country: "US",
      city: null,
    });
  });

  it.each([
    ["one city is unknown", RAWALPINDI, SOMEWHERE_IN_PAKISTAN],
    ["the other city is unknown", SOMEWHERE_IN_PAKISTAN, RAWALPINDI],
    ["both are unknown", SOMEWHERE_IN_PAKISTAN, "203.135.0.1"],
  ])("is true in one country when %s", (_when, before, now) => {
    expect(onlySameCountryKnown(before, now)).toBe(true);
  });

  it.each([
    ["both cities are known", RAWALPINDI, LAHORE],
    ["the countries differ", SOMEWHERE_IN_PAKISTAN, SOMEWHERE_IN_THE_US],
    ["an address can't be located", null, SOMEWHERE_IN_PAKISTAN],
  ])("is false when %s", (_when, before, now) => {
    expect(onlySameCountryKnown(before, now)).toBe(false);
  });
});
