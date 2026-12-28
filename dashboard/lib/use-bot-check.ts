"use client";

import { currentTheme } from "@/lib/theme";
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { fetchSignUpCheck } from "@/lib/api";

const SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** Longest wait for Cloudflare when someone submits before it has decided. */
const WAIT_MS = 15_000;

interface Turnstile {
  render(container: HTMLElement, options: Record<string, unknown>): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

function loadTurnstile(): Promise<Turnstile> {
  const loaded = () =>
    (window as unknown as { turnstile?: Turnstile }).turnstile;
  return new Promise((resolve, reject) => {
    const turnstile = loaded();
    if (turnstile) return resolve(turnstile);
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const ready = loaded();
      if (ready) resolve(ready);
      else reject(new Error("Turnstile didn't load"));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("Turnstile didn't load"));
    };
    document.head.append(script);
  });
}

type State =
  | "off"
  | "working"
  | "needs_click"
  | "passed"
  | "failed"
  | "not_loaded";

/**
 * The bot check on our own sign-up form (Cloudflare Turnstile). The container
 * is an empty element inside the form; nothing shows in it unless Cloudflare
 * wants a click. The SDK's sign-up form has its own copy of this
 * (sdk/src/components/bot-check.ts), because the dashboard doesn't use the SDK.
 */
export function useBotCheck(containerRef: RefObject<HTMLDivElement | null>) {
  const state = useRef<State>("off");
  const token = useRef<string | undefined>(undefined);
  const onChange = useRef<(() => void) | null>(null);
  const restart = useRef<(() => void) | null>(null);

  const set = useCallback((next: State, answer?: string) => {
    state.current = next;
    token.current = answer;
    onChange.current?.();
  }, []);

  useEffect(() => {
    let stopped = false;
    let remove: (() => void) | undefined;
    // If the settings can't be read, the API still asks for the check.
    void fetchSignUpCheck()
      .catch(() => ({ turnstileSiteKey: null }))
      .then(async ({ turnstileSiteKey }) => {
        if (!turnstileSiteKey || stopped) return;
        set("working");
        try {
          const turnstile = await loadTurnstile();
          if (stopped || !containerRef.current) return;
          const id = turnstile.render(containerRef.current, {
            sitekey: turnstileSiteKey,
            action: "sign-up",
            appearance: "interaction-only",
            size: "flexible",
            theme: currentTheme(),
            callback: (answer: string) => set("passed", answer),
            "expired-callback": () => set("working"),
            "timeout-callback": () => set("needs_click"),
            "error-callback": () => set("failed"),
            "before-interactive-callback": () => set("needs_click"),
            "after-interactive-callback": () => {
              if (state.current === "needs_click") set("working");
            },
          });
          restart.current = () => {
            set("working");
            turnstile.reset(id);
          };
          remove = () => turnstile.remove(id);
        } catch {
          if (!stopped) set("not_loaded");
        }
      });
    return () => {
      stopped = true;
      restart.current = null;
      remove?.();
      set("off");
    };
  }, [set, containerRef]);

  /**
   * The answer to send with the sign-up, once Cloudflare has decided.
   * Undefined when there is none: `state()` says why.
   */
  const answer = useCallback(async () => {
    if (state.current === "working") {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, WAIT_MS);
        onChange.current = () => {
          if (state.current === "working") return;
          clearTimeout(timer);
          resolve();
        };
      });
      onChange.current = null;
    }
    return token.current;
  }, []);

  /** Asks for a new answer after a failed try: each one works only once. */
  const reset = useCallback(() => restart.current?.(), []);

  const getState = useCallback(() => state.current, []);

  return { answer, reset, state: getState };
}
