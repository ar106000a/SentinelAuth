import { describe, expect, it } from "vitest";
import { computeHourFamiliarity } from "../lib/hour-familiarity.js";

const profile = (entries: Record<number, number>) =>
  Array.from({ length: 24 }, (_, h) => entries[h] ?? 0);

describe("computeHourFamiliarity", () => {
  it("returns 0.5 with no usable history", () => {
    expect(computeHourFamiliarity(null, 10)).toBe(0.5);
    expect(computeHourFamiliarity([], 10)).toBe(0.5);
    expect(computeHourFamiliarity(profile({}), 10)).toBe(0.5);
  });

  it("scores the user's usual hour 1 and a never-seen hour 0", () => {
    const p = profile({ 9: 20, 10: 30, 11: 20 });
    expect(computeHourFamiliarity(p, 10)).toBe(1);
    expect(computeHourFamiliarity(p, 3)).toBe(0);
  });

  it("is relative to the user's peak, not a share of all logins", () => {
    // Logs in evenly across 8 working hours: each hour is a usual hour.
    const p = profile({
      9: 5,
      10: 5,
      11: 5,
      12: 5,
      13: 5,
      14: 5,
      15: 5,
      16: 5,
    });
    expect(computeHourFamiliarity(p, 12)).toBe(1);
    expect(computeHourFamiliarity(p, 9)).toBeGreaterThan(0.7);
  });

  it("smooths over neighbouring hours, wrapping around midnight", () => {
    const p = profile({ 23: 20 });
    expect(computeHourFamiliarity(p, 0)).toBe(0.5);
    expect(computeHourFamiliarity(p, 22)).toBe(0.5);
  });

  it("blends toward 0.5 while history is short", () => {
    const p = profile({ 10: 2 });
    // 2 logins: 20% confidence. Usual hour 0.2*1 + 0.8*0.5 = 0.6
    expect(computeHourFamiliarity(p, 10)).toBe(0.6);
    expect(computeHourFamiliarity(p, 3)).toBe(0.4);
  });
});
