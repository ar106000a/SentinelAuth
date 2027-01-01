// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

/** Loads the module as it is on a runtime without these globals. */
async function withoutGlobals(...names: string[]) {
  for (const name of names) vi.stubGlobal(name, undefined);
  vi.resetModules();
  return import("./events.js");
}

afterEach(() => vi.unstubAllGlobals());

describe("events", () => {
  it.each([
    ["every global (browsers, Node 19 and later)", []],
    ["no CustomEvent (Node 18)", ["CustomEvent"]],
    [
      "no events at all (React Native before 0.88)",
      ["CustomEvent", "EventTarget"],
    ],
  ])("reach the listener with their detail: %s", async (_name, missing) => {
    const { EventTargetBase, createEvent } = await withoutGlobals(...missing);
    const target = new EventTargetBase();
    const seen: unknown[] = [];
    target.addEventListener("auth-change", (e) =>
      seen.push(e.type, (e as CustomEvent).detail)
    );

    target.dispatchEvent(createEvent("auth-change", { signedIn: true }));

    expect(seen).toEqual(["auth-change", { signedIn: true }]);
  });
});
