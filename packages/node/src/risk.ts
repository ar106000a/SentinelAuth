import { randomUUID } from "node:crypto";
import type { Send } from "./http";

export interface SignIn {
  /** Your own ID for the user. No email address. */
  userId: string | number;
  /** A random ID that your server keeps in an HttpOnly cookie. */
  deviceId: string;
  /** The visitor's address, not your proxy's. */
  ip: string;
  userAgent?: string | null;
  /** True when this sign-in goes through whatever we answer. */
  completed?: boolean;
}

export type RiskSignal =
  | "new_device"
  | "impossible_travel"
  | "unusual_hour"
  | "failed_attempts"
  | "many_addresses"
  | "long_inactive";

export interface RiskCheck {
  /** For reportOutcome(). Null when this month's checks are used up. */
  id: string | null;
  /** 0 to 1, higher is riskier. It isn't a probability. */
  score: number | null;
  /** Why there is no score, if there is none. */
  status: "scored" | "no_history" | "engine_unavailable" | "limit_reached";
  /** What was unusual. Don't show it to the person signing in. */
  signals: RiskSignal[];
  history: "none" | "short" | "enough";
  missing: "location"[];
  modelVersion: string | null;
}

export type RiskOutcome =
  | "completed"
  | "challenge_passed"
  | "challenge_failed"
  | "account_takeover";

/** People are waiting to get in. */
const TIMEOUT_MS = 2000;

/**
 * For apps with a login of their own. Checks and reports never throw: when
 * something fails, `onRiskError` hears of it and your sign-in goes on.
 */
export class Risk {
  readonly #send: Send;
  readonly #onError: (error: unknown) => void;

  /** @internal */
  constructor(send: Send, onError: (error: unknown) => void) {
    this.#send = send;
    this.#onError = onError;
  }

  /** After the password check. Null when there is no answer. */
  check(
    signIn: SignIn,
    options: { idempotencyKey?: string } = {}
  ): Promise<RiskCheck | null> {
    return this.#quietly<RiskCheck>({
      path: "/api/risk/checks",
      body: signIn,
      headers: { "Idempotency-Key": options.idempotencyKey ?? randomUUID() },
      repeatable: true,
    });
  }

  /** How a sign-in ended. Takes `check?.id`, so it needs no `if`. */
  async reportOutcome(
    checkId: string | null | undefined,
    outcome: RiskOutcome
  ): Promise<void> {
    if (!checkId) return;
    await this.#quietly({
      path: `/api/risk/checks/${encodeURIComponent(checkId)}/outcome`,
      body: { outcome },
    });
  }

  /** A wrong password. */
  async reportFailure(userId: string | number): Promise<void> {
    await this.#quietly({ path: "/api/risk/failures", body: { userId } });
  }

  /** Forgets a user you deleted. This one throws, so that you can try again. */
  async deleteUser(userId: string | number): Promise<void> {
    await this.#send({
      method: "POST",
      path: "/api/risk/users/delete",
      body: { userId },
    });
  }

  async #quietly<T>(call: {
    path: string;
    body: unknown;
    headers?: Record<string, string>;
    repeatable?: boolean;
  }): Promise<T | null> {
    try {
      return await this.#send<T>({
        method: "POST",
        timeoutMs: TIMEOUT_MS,
        ...call,
      });
    } catch (error) {
      this.#onError(error);
      return null;
    }
  }
}
