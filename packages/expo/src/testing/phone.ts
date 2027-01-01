/** A pretend phone and server for the tests. */
import { vi } from "vitest";

export const API_URL = "https://api.sentinel.local";
export const KEY = "pk_expo_tests";

const config = () => ({
  name: "Example Game",
  ios: { bundleIdentifier: "com.example.game" },
  android: { package: "com.example.game.android" },
});

export const phone = {
  /** What SecureStore holds. Stays when the app restarts. */
  keychain: new Map<string, string>(),
  writeOptions: [] as unknown[],
  unreadable: false,
  unwritable: false,
  config: config() as ReturnType<typeof config> | null,
  reset() {
    this.keychain.clear();
    this.writeOptions = [];
    this.unreadable = false;
    this.unwritable = false;
    this.config = config();
  },
};

const b64url = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
export const accessToken = (n = 1, secondsLeft = 900) =>
  `${b64url({ alg: "RS256" })}.${b64url({
    sub: "user-1",
    email: "player@example.com",
    tenantId: "t1",
    isVerified: true,
    n,
    exp: Math.floor(Date.now() / 1000) + secondsLeft,
  })}.sig`;

export const signedIn = (n = 1, secondsLeft?: number) => ({
  mfaRequired: false,
  userId: "user-1",
  accessToken: accessToken(n, secondsLeft),
  refreshToken: `refresh-${n}`,
  transport: {
    mode: "body",
    carrier: "body",
    hostUrl: null,
    version: 1,
    migration: "none",
  },
});

export interface Sent {
  path: string;
  body: Record<string, unknown> | undefined;
  headers: Record<string, string>;
}
type Reply = (body: Sent["body"]) => unknown;

export class Refusal {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly message: string
  ) {}
}

/** Answers by path. A path without an answer fails like a lost connection. */
export function server(routes: Record<string, unknown | Reply>) {
  const sent: Sent[] = [];
  const replies = new Map(Object.entries(routes));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const path = url.replace(API_URL, "").replace(/\?.*/, "");
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ path, body, headers: init.headers as Sent["headers"] });
      if (!replies.has(path)) throw new TypeError("Network request failed");
      const reply = replies.get(path);
      const data = await (typeof reply === "function" ? reply(body) : reply);
      const refused = data instanceof Refusal;
      return {
        ok: !refused,
        status: refused ? data.status : 200,
        json: async () =>
          refused
            ? {
                success: false,
                error: { code: data.code, message: data.message },
              }
            : { success: true, data },
      };
    })
  );
  return {
    sent,
    to: (path: string) => sent.filter((s) => s.path === path),
    answer: (path: string, reply: unknown | Reply) => replies.set(path, reply),
    lose: (path: string) => replies.delete(path),
  };
}
