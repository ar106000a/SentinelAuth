// A score decides whether a sign-in needs a code, so an answer from the risk
// engine that holds no usable score must not pass for "no risk".
import { describe, it, expect, vi, afterEach } from "vitest";
import axios from "axios";
import { getRiskScore } from "../services/risk.service.js";

// The setup file replaces it for every test; here the real one is needed.
vi.unmock("../services/risk.service.js");

const features = {} as Parameters<typeof getRiskScore>[0];

function engineAnswers(data: unknown) {
  vi.spyOn(axios, "post").mockResolvedValue({ status: 200, data });
}

afterEach(() => vi.restoreAllMocks());

describe("getRiskScore", () => {
  it("uses the engine's score", async () => {
    engineAnswers({ risk_score: 0.42, model_version: "test" });
    const onOutcome = vi.fn();
    expect(await getRiskScore(features, false, "trace", onOutcome)).toBe(0.42);
    expect(onOutcome).toHaveBeenCalledExactlyOnceWith({
      source: "model",
      modelVersion: "test",
    });
  });

  it.each([
    ["is missing", {}],
    ["is null", { risk_score: null }],
    ["is not a number", { risk_score: Number.NaN }],
    ["is text", { risk_score: "0.1" }],
    ["is missing because the answer is empty", null],
  ])("treats the engine as unreachable when the score %s", async (_, data) => {
    engineAnswers(data);
    const onOutcome = vi.fn();
    // The app's own setting then decides: ask for a code, or a neutral score.
    expect(await getRiskScore(features, false, "trace", onOutcome)).toBe(1);
    expect(await getRiskScore(features, true, "trace", onOutcome)).toBe(0.5);
    expect(onOutcome.mock.calls).toEqual([
      [{ source: "fallback", modelVersion: null }],
      [{ source: "fallback", modelVersion: null }],
    ]);
  });
});
