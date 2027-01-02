import { version } from "../package.json";
import { SentinelAuthConfigError, SentinelAuthError } from "./errors";

export interface Call {
  method: "GET" | "POST" | "DELETE";
  path: string;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  /** Doing it twice is the same as doing it once. */
  repeatable?: boolean;
  timeoutMs?: number;
}

export type Send = <T>(call: Call) => Promise<T>;

export function createSend(options: {
  apiUrl: string;
  secretKey: string | undefined;
  timeoutMs: number;
  fetch: typeof fetch;
}): Send {
  const apiUrl = options.apiUrl.trim().replace(/\/+$/, "");

  // Checked at the first call: an app that only checks tokens needs no key.
  const secretKey = () => {
    const key = options.secretKey?.trim();
    if (!key) {
      throw new SentinelAuthConfigError(
        "SentinelAuth: the secret key is missing. Set SENTINEL_SECRET_KEY on your server, or pass secretKey."
      );
    }
    if (key.startsWith("pk_")) {
      throw new SentinelAuthConfigError(
        "SentinelAuth: this is the publishable key (pk_…). Your server needs the secret key (sk_…)."
      );
    }
    return key;
  };

  return async <T>(call: Call): Promise<T> => {
    const url = new URL(`${apiUrl}${call.path}`);
    for (const [name, value] of Object.entries(call.query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    const headers = {
      Authorization: `Bearer ${secretKey()}`,
      "User-Agent": `sentinelauth-node/${version}`,
      ...(call.body !== undefined && { "Content-Type": "application/json" }),
      ...call.headers,
    };
    const ask = () =>
      options.fetch(url, {
        method: call.method,
        headers,
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
        signal: AbortSignal.timeout(call.timeoutMs ?? options.timeoutMs),
      });

    try {
      return await read<T>(
        await ask().catch((error: unknown) => {
          // Not after a timeout: whoever waits has waited long enough.
          if (!call.repeatable || isTimeout(error)) throw error;
          return ask();
        })
      );
    } catch (error) {
      if (error instanceof SentinelAuthError) throw error;
      throw new SentinelAuthError(
        isTimeout(error)
          ? "SentinelAuth didn't answer in time."
          : "SentinelAuth couldn't be reached.",
        0,
        "NO_CONNECTION",
        undefined,
        { cause: error }
      );
    }
  };
}

const isTimeout = (error: unknown) =>
  error instanceof Error && error.name === "TimeoutError";

async function read<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: { data?: T; error?: { message?: string; code?: string } } | null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (res.ok && json?.data !== undefined) return json.data;

  const wait = Number(res.headers.get("retry-after"));
  throw new SentinelAuthError(
    json?.error?.message ?? `SentinelAuth answered with status ${res.status}.`,
    res.status,
    json?.error?.code ?? "UNEXPECTED_ANSWER",
    wait > 0 ? wait : undefined
  );
}
