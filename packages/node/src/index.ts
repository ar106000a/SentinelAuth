import { createSend } from "./http";
import { Risk } from "./risk";
import {
  bearerToken,
  createTokenReader,
  header,
  type HeadersLike,
  type Session,
} from "./tokens";
import { Users } from "./users";
import { Webhooks } from "./webhooks";

export interface SentinelAuthOptions {
  /** `sk_…`, for users and the risk check. Default: SENTINEL_SECRET_KEY. */
  secretKey?: string;
  /** For access tokens, from the dashboard. Default: SENTINEL_JWKS_URL. */
  jwksUrl?: string;
  /**
   * `whsec_…`. Two while you replace one by another.
   * Default: SENTINEL_WEBHOOK_SECRET.
   */
  webhookSecret?: string | string[];
  /** Default: SENTINEL_API_URL, or https://api.sentinelauth.org. */
  apiUrl?: string;
  /** How long to wait for an answer about users. Default: 10 seconds. */
  timeoutMs?: number;
  /** Hears of failed risk checks. Default: console.error. */
  onRiskError?: (error: unknown) => void;
  /** Instead of the built-in fetch, for tests and proxies. */
  fetch?: typeof fetch;
}

/** Make one when your server starts and share it. It keeps the keys it loaded. */
export class SentinelAuth {
  readonly users: Users;
  readonly risk: Risk;
  readonly webhooks: Webhooks;

  /** Null for a token that is expired, changed or not from this app. */
  readonly verifyToken: (token: string) => Promise<Session | null>;

  constructor(options: SentinelAuthOptions = {}) {
    const env = process.env;
    const send = createSend({
      apiUrl:
        options.apiUrl ||
        env.SENTINEL_API_URL ||
        "https://api.sentinelauth.org",
      secretKey: options.secretKey ?? env.SENTINEL_SECRET_KEY,
      timeoutMs: options.timeoutMs ?? 10_000,
      fetch: options.fetch ?? ((...args) => fetch(...args)),
    });
    this.verifyToken = createTokenReader(
      options.jwksUrl ?? env.SENTINEL_JWKS_URL
    );
    this.users = new Users(send);
    this.risk = new Risk(
      send,
      options.onRiskError ??
        ((error) => console.error("SentinelAuth risk check failed:", error))
    );
    this.webhooks = new Webhooks(
      options.webhookSecret ?? env.SENTINEL_WEBHOOK_SECRET
    );
  }

  /**
   * Who sent this request, by its `Authorization: Bearer …` header, or null.
   * Takes a request of Node, Express, Fastify or fetch, or the header itself.
   */
  async authenticate(
    request: { headers: HeadersLike } | string | null | undefined
  ): Promise<Session | null> {
    const token = bearerToken(
      typeof request === "string"
        ? request
        : request
          ? header(request.headers, "authorization")
          : undefined
    );
    return token ? this.verifyToken(token) : null;
  }
}

export {
  SentinelAuthConfigError,
  SentinelAuthError,
  WebhookSignatureError,
} from "./errors";
export type { RiskCheck, RiskOutcome, RiskSignal, SignIn } from "./risk";
export type { Session } from "./tokens";
export type { User, UserFilter, UserPage, UserSession } from "./users";
export type { WebhookEvent } from "./webhooks";
