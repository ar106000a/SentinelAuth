/**
 * The bot check on sign-up forms: Cloudflare's Turnstile widget, which tells
 * people from scripts. It stays hidden unless Cloudflare wants a click.
 */
const SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** Longest wait for the widget when someone submits before it is done. */
const WAIT_MS = 15_000;

interface Turnstile {
  render(container: HTMLElement, options: Record<string, unknown>): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

const loadedTurnstile = () =>
  (window as unknown as { turnstile?: Turnstile }).turnstile;

let loading: Promise<Turnstile> | null = null;

function loadTurnstile(): Promise<Turnstile> {
  const loaded = loadedTurnstile();
  if (loaded) return Promise.resolve(loaded);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    const fail = () => {
      script.remove();
      loading = null; // so that a later form can try again
      reject(new Error("Turnstile didn't load"));
    };
    script.onload = () => {
      const turnstile = loadedTurnstile();
      if (turnstile) resolve(turnstile);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

/**
 * Light text means a dark page. Turnstile's own choice follows the computer's
 * setting, which would show a black box on a light app.
 */
function themeFor(element: HTMLElement): "light" | "dark" | "auto" {
  const { color } = getComputedStyle(element);
  const [a, b, c] = (color.match(/[\d.]+/g) ?? []).map(Number);
  let lightness: number; // 0 to 1
  if (/^rgb/.test(color)) lightness = (0.299 * a + 0.587 * b + 0.114 * c) / 255;
  else if (/^okl(ab|ch)/.test(color)) lightness = a;
  else if (/^l(ab|ch)/.test(color)) lightness = a / 100;
  else return "auto";
  return lightness > 0.5 ? "dark" : "light";
}

export type BotCheckState =
  /** The app doesn't use the check. */
  | "off"
  /** Cloudflare is still deciding. */
  | "working"
  /** The person has to tick the box that is now showing. */
  | "needs_click"
  | "passed"
  /** Cloudflare gave no answer. It keeps trying by itself. */
  | "failed"
  /** An ad blocker, the page's security policy or the network stopped it. */
  | "not_loaded";

export class BotCheck {
  private current: BotCheckState = "off";
  private token: string | undefined;
  private siteKey: string | null = null;
  private widget: { turnstile: Turnstile; id: string } | null = null;
  private listeners = new Set<() => void>();

  /** The container must be on the page before start() is called. */
  constructor(private container: HTMLElement) {}

  get state(): BotCheckState {
    return this.current;
  }

  async start(siteKey: string): Promise<void> {
    if (this.siteKey === siteKey && this.current !== "not_loaded") return;
    this.stop();
    this.siteKey = siteKey;
    this.set("working");
    try {
      const turnstile = await loadTurnstile();
      // Stopped, or started again, while the script was loading.
      if (this.siteKey !== siteKey || this.widget) return;
      const id = turnstile.render(this.container, {
        sitekey: siteKey,
        action: "sign-up",
        appearance: "interaction-only",
        size: "flexible",
        theme: themeFor(this.container),
        callback: (token: string) => this.set("passed", token),
        "expired-callback": () => this.set("working"),
        "timeout-callback": () => this.set("needs_click"),
        "error-callback": () => this.set("failed"),
        "before-interactive-callback": () => this.set("needs_click"),
        "after-interactive-callback": () => {
          if (this.current === "needs_click") this.set("working");
        },
      });
      this.widget = { turnstile, id };
    } catch {
      if (this.siteKey === siteKey) this.set("not_loaded");
    }
  }

  /**
   * The answer to send with the sign-up. Waits for it while Cloudflare is
   * deciding. Undefined when there is none: `state` says why.
   */
  async answer(): Promise<string | undefined> {
    if (this.current === "working") {
      await new Promise<void>((resolve) => {
        const done = () => {
          if (this.current === "working") return;
          clearTimeout(timer);
          this.listeners.delete(done);
          resolve();
        };
        const timer = setTimeout(() => {
          this.listeners.delete(done);
          resolve();
        }, WAIT_MS);
        this.listeners.add(done);
      });
    }
    return this.token;
  }

  /** Asks for a new answer: each one works only once. */
  reset(): void {
    if (!this.widget) return;
    this.set("working");
    this.widget.turnstile.reset(this.widget.id);
  }

  stop(): void {
    this.widget?.turnstile.remove(this.widget.id);
    this.widget = null;
    this.siteKey = null;
    this.set("off");
  }

  private set(state: BotCheckState, token?: string): void {
    this.current = state;
    this.token = token;
    for (const listener of [...this.listeners]) listener();
  }
}
