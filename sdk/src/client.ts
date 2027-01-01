import type { SessionManager } from "./session-manager";
import { traceFlowEvent } from "@sentinelauth/types";
import { randomId } from "./utils/randomId";

export interface StorageAdapter {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem(key: string): void | Promise<void>;
}

export interface SentinelAuthConfig {
  apiUrl: string;
  /** Your publishable key (pk_…) from Dashboard → API keys. Safe in browser code. */
  publishableKey?: string;
  /**
   * @deprecated Use `publishableKey`. Still accepted; never pass a secret key
   * (sk_…) here: browsers are refused secret keys.
   */
  apiKey?: string;
  storage?: StorageAdapter;
}

/**
 * The key the SDK sends, from `publishableKey` or the deprecated `apiKey`,
 * with warnings for the deprecated option and for secret keys in a browser.
 */
export function resolveApiKey(config: SentinelAuthConfig): string {
  const key = config.publishableKey ?? config.apiKey;
  if (!key) {
    throw new Error("SentinelAuth: publishableKey is required");
  }
  if (!config.publishableKey) {
    console.warn(
      "SentinelAuth: the 'apiKey' option is deprecated; pass your publishable key as 'publishableKey'."
    );
  }
  if (!key.startsWith("pk_") && typeof window !== "undefined") {
    console.warn(
      "SentinelAuth: this looks like a secret key. Secret keys must never be in browser code; use your publishable key (pk_…) from Dashboard → API keys."
    );
  }
  return key;
}

/** What HttpClient needs: the resolved key, never the raw config. */
export interface HttpClientConfig {
  apiUrl: string;
  apiKey: string;
  /** Sent with every request. */
  headers?: Record<string, string>;
}

export interface RequestTarget {
  baseUrl: string;
  credentials: RequestCredentials;
  /** Give up after this long. Default: 30 seconds. */
  timeLimitMs?: number;
}

export class SentinelAuthError extends Error {
  constructor(
    message: string,
    public code: string,
    public statusCode: number
  ) {
    super(message);
    this.name = "SentinelAuthError";
  }
}

const TIME_LIMIT_MS = 30_000;

/** A signal that fires after `ms`. Call `clear` once the answer is here. */
function timeLimit(ms: number): { signal?: AbortSignal; clear: () => void } {
  if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) {
    return { signal: AbortSignal.timeout(ms), clear: () => {} };
  }
  // React Native before 0.88, and browsers from before 2022.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

/** `fetch` failed: no connection, no answer in time, or blocked on the way. */
function unreachable(cause: unknown): TypeError {
  const error = new TypeError(
    "Couldn't reach the sign-in server. Check your connection and try again."
  );
  return Object.assign(error, { cause });
}

export class HttpClient {
  private baseUrl: string;
  private apiKey: string;
  private headers: Record<string, string>;
  private sessionManager: SessionManager | null = null;

  constructor(config: HttpClientConfig) {
    this.baseUrl = config.apiUrl.replace(/\/$/, ""); // strip trailing slash
    this.apiKey = config.apiKey;
    this.headers = config.headers ?? {};
  }

  getApiUrl(): string {
    return this.baseUrl;
  }

  /** Wired up by SentinelAuth once both instances exist -- same
   * deferred-wiring convention as every component's setSdk(). */
  attachSessionManager(sessionmanager: SessionManager) {
    this.sessionManager = sessionmanager;
  }

  private async request<TResponse>(
    method: "GET" | "POST",
    path: string,
    body: unknown,
    extraHeaders: Record<string, string>,
    isRetry: boolean,
    targetOverride?: RequestTarget
  ): Promise<TResponse> {
    const traceId = extraHeaders["X-Request-ID"] ?? randomId();
    const startedAt = Date.now();
    const target: RequestTarget = targetOverride ??
      this.sessionManager?.getRequestTarget?.() ?? {
        baseUrl: this.baseUrl,
        credentials: "omit",
      };

    traceFlowEvent({
      traceId,
      workspace: "sdk",
      file: "sdk/src/client.ts",
      fnOrRoute: `HttpClient.${method} ${path}`,
      direction: "enter",
      durationMs: 0,
      metadata: { method },
    });
    const limit = timeLimit(target.timeLimitMs ?? TIME_LIMIT_MS);
    let res: Response;
    try {
      res = await fetch(`${target.baseUrl}${path}`, {
        method,
        credentials: target.credentials,
        headers: {
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
          ...this.headers,
          ...extraHeaders,
          "X-Request-ID": traceId,
          Authorization: `Bearer ${this.apiKey}`,
        },
        ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
        signal: limit.signal,
      });
    } catch (error) {
      limit.clear();
      traceFlowEvent({
        traceId,
        workspace: "sdk",
        file: "sdk/src/client.ts",
        fnOrRoute: `HttpClient.${method} ${path}`,
        direction: "error",
        durationMs: Date.now() - startedAt,
        metadata: {
          method,
          errorType: error instanceof Error ? error.name : "UnknownError",
        },
      });
      throw unreachable(error);
    }
    let parsed;
    try {
      parsed = await res.json();
    } finally {
      limit.clear();
    }

    if (res.ok && parsed.success !== false) {
      traceFlowEvent({
        traceId,
        workspace: "sdk",
        file: "sdk/src/client.ts",
        fnOrRoute: `HttpClient.${method} ${path}`,
        direction: "exit",
        durationMs: Date.now() - startedAt,
        metadata: { method, status: res.status },
      });
      return parsed.data as TResponse;
    }

    traceFlowEvent({
      traceId,
      workspace: "sdk",
      file: "sdk/src/client.ts",
      fnOrRoute: `HttpClient.${method} ${path}`,
      direction: "error",
      durationMs: Date.now() - startedAt,
      metadata: {
        method,
        status: res.status,
        errorCode: parsed.error?.code,
      },
    });

    // Only ever attempt a refresh-and-retry for requests that carried
    // an authenticated user's token in the first place.
    const isUserAuthenticated = "X-User-Token" in extraHeaders;
    const is401 = res.status === 401;

    if (isUserAuthenticated && is401 && !isRetry && this.sessionManager) {
      try {
        const newToken = await this.sessionManager.refreshIfNeeded();
        const retriedHeaders = {
          ...extraHeaders,
          "X-User-Token": newToken,
          "X-Request-ID": traceId,
        };
        return this.request<TResponse>(
          method,
          path,
          body,
          retriedHeaders,
          true,
          targetOverride
        );
      } catch {
        // Refresh failed -- fall through and surface the ORIGINAL 401
      }
    }

    throw new SentinelAuthError(
      parsed.error?.message ?? "Request failed",
      parsed.error?.code ?? "UNKNOWN_ERR",
      res.status
    );
  }

  async post<TResponse>(
    path: string,
    body: unknown,
    extraHeaders: Record<string, string> = {}
  ): Promise<TResponse> {
    return this.request<TResponse>("POST", path, body, extraHeaders, false);
  }

  async postWithTarget<TResponse>(
    target: RequestTarget,
    path: string,
    body: unknown,
    extraHeaders: Record<string, string> = {}
  ): Promise<TResponse> {
    return this.request<TResponse>(
      "POST",
      path,
      body,
      extraHeaders,
      false,
      target
    );
  }

  async get<TResponse>(
    path: string,
    extraHeaders: Record<string, string> = {}
  ): Promise<TResponse> {
    return this.request<TResponse>("GET", path, undefined, extraHeaders, false);
  }
}
