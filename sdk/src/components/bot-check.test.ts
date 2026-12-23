import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./register-form.js";
import { SentinelAuthError, type SentinelAuth } from "../index.js";

const SITE_KEY = "0x4AAAAAAABbCcDdEeFfGgHh";

/** Stands in for Cloudflare's script. */
function fakeTurnstile() {
  let options: Record<string, (value?: string) => void> = {};
  const api = {
    render: vi.fn((_el: HTMLElement, o: typeof options) => {
      options = o;
      return "widget-1";
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
  return {
    api,
    pass: (token: string) => options.callback(token),
    askForClick: () => options["before-interactive-callback"](),
    fail: () => options["error-callback"]("600010"),
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

let turnstile: ReturnType<typeof fakeTurnstile>;
let register: ReturnType<typeof vi.fn>;
let siteKey: string | null;

async function openForm() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const el = document.createElement("sentinel-auth-register") as any;
  document.body.appendChild(el);
  el.setSdk({
    register,
    getSignInProviders: async () => ({
      google: false,
      turnstileSiteKey: siteKey,
    }),
  } as unknown as SentinelAuth);
  await tick();
  const root = el.shadowRoot as ShadowRoot;
  for (const id of ["password", "confirm-password"]) {
    root.querySelector<HTMLInputElement>(`#${id}`)!.value = "SecurePass!1";
  }
  root.querySelector<HTMLInputElement>("#email")!.value = "a@example.com";
  return {
    el,
    submit: async () => {
      root
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { cancelable: true }));
      await tick();
    },
    error: () => root.querySelector(".form-error")!.textContent,
    busy: () => root.querySelector("button")!.disabled,
  };
}

const sentToken = (call = 0) => register.mock.calls[call][2].botCheckToken;
const refused = () =>
  new SentinelAuthError("Not a person", "BOT_CHECK_FAILED", 403);

beforeEach(() => {
  document.body.innerHTML = "";
  siteKey = SITE_KEY;
  register = vi.fn().mockResolvedValue({ message: "ok" });
  turnstile = fakeTurnstile();
  vi.stubGlobal("turnstile", turnstile.api);
});

afterEach(() => vi.unstubAllGlobals());

describe("the bot check in the sign-up form", () => {
  it("does nothing for an app that doesn't use it", async () => {
    siteKey = null;
    const form = await openForm();
    await form.submit();
    expect(turnstile.api.render).not.toHaveBeenCalled();
    expect(register).toHaveBeenCalledOnce();
    expect(sentToken()).toBeUndefined();
  });

  it("sends Cloudflare's answer with the sign-up", async () => {
    const form = await openForm();
    expect(turnstile.api.render.mock.calls[0][1]).toMatchObject({
      sitekey: SITE_KEY,
      appearance: "interaction-only",
    });
    turnstile.pass("answer-1");
    await form.submit();
    expect(sentToken()).toBe("answer-1");
  });

  it.each([
    ["rgb(26, 26, 26)", "light"],
    ["rgb(237, 237, 239)", "dark"],
    ["oklch(0.145 0 0)", "light"],
    ["lab(96.5 0 0)", "dark"],
    ["color(srgb 1 1 1)", "auto"],
  ])("with text in %s asks for a %s box", async (color, theme) => {
    // jsdom doesn't work out CSS variables inside a shadow root.
    const spy = vi.spyOn(window, "getComputedStyle").mockReturnValue({
      color,
    } as CSSStyleDeclaration);
    await openForm();
    spy.mockRestore();
    expect(turnstile.api.render.mock.calls[0][1]).toMatchObject({ theme });
  });

  it("waits for the answer when someone is faster than Cloudflare", async () => {
    const form = await openForm();
    await form.submit();
    expect(register).not.toHaveBeenCalled();
    expect(form.busy()).toBe(true);
    turnstile.pass("late-answer");
    await tick();
    expect(sentToken()).toBe("late-answer");
  });

  it("asks the person to tick the box when Cloudflare wants a click", async () => {
    const form = await openForm();
    turnstile.askForClick();
    await form.submit();
    expect(form.error()).toMatch(/tick the box/i);
    expect(form.busy()).toBe(false);
    expect(register).not.toHaveBeenCalled();
    turnstile.pass("after-click");
    await form.submit();
    expect(sentToken()).toBe("after-click");
  });

  it("gets a new answer after a failed try, because each works only once", async () => {
    register.mockRejectedValueOnce(
      new SentinelAuthError("In a breach", "VALIDATION_ERROR", 400)
    );
    const form = await openForm();
    turnstile.pass("answer-1");
    await form.submit();
    expect(turnstile.api.reset).toHaveBeenCalledWith("widget-1");
    turnstile.pass("answer-2");
    await form.submit();
    expect(sentToken(1)).toBe("answer-2");
  });

  it("still tries when Cloudflare gives no answer, and shows what the API says", async () => {
    register.mockRejectedValueOnce(refused());
    const form = await openForm();
    turnstile.fail();
    await form.submit();
    expect(sentToken()).toBeUndefined();
    expect(form.error()).toBe("Not a person");
  });

  it("says what to do when an ad blocker stops the check", async () => {
    vi.unstubAllGlobals();
    register.mockRejectedValueOnce(refused());
    const form = await openForm();
    document
      .querySelector('script[src^="https://challenges.cloudflare.com"]')!
      .dispatchEvent(new Event("error"));
    await tick();
    await form.submit();
    expect(form.error()).toMatch(/ad blocker/i);
  });

  it("starts the check if the app turned it on after the form opened", async () => {
    siteKey = null;
    register.mockRejectedValueOnce(refused());
    const form = await openForm();
    siteKey = SITE_KEY;
    await form.submit();
    await tick();
    turnstile.pass("answer-1");
    await form.submit();
    expect(sentToken(1)).toBe("answer-1");
  });

  it("shows one widget when the SDK is connected twice, and removes it with the form", async () => {
    const form = await openForm();
    form.el.setSdk(form.el.sdk);
    await tick();
    expect(turnstile.api.render).toHaveBeenCalledOnce();
    form.el.remove();
    expect(turnstile.api.remove).toHaveBeenCalledWith("widget-1");
  });
});
