import { SentinelAuthError } from "./errors";
import type { Send } from "./http";

export interface User {
  /** `sub` in access tokens, `userId` in webhooks. */
  id: string;
  email: string;
  /** They confirmed their email address. */
  isVerified: boolean;
  /** They turned two-factor on. */
  mfaEnabled: boolean;
  /** Your team keeps them out. */
  blocked: boolean;
  /** They reported a change that wasn't theirs. */
  frozen: boolean;
  /** ISO 8601, as all dates. Null if they never signed in. */
  lastLoginAt: string | null;
  createdAt: string;
}

export interface UserSession {
  id: string;
  /** For people to recognise it by, such as "Chrome on macOS". */
  device: string;
  ipAddress: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface UserFilter {
  /** Only the user with exactly this address. */
  email?: string;
  /** How many per page: 20, and 100 at most. */
  limit?: number;
}

export interface UserPage {
  users: User[];
  /** For the next page; null on the last. */
  nextCursor: string | null;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What isn't an ID belongs to nobody, and must not get into an address. */
function known(what: string, id: string): string {
  if (!ID.test(id)) {
    throw new SentinelAuthError(`${what} not found`, 404, "NOT_FOUND");
  }
  return id;
}

export class Users {
  readonly #send: Send;

  /** @internal */
  constructor(send: Send) {
    this.#send = send;
  }

  /** One page, newest first. */
  list(filter: UserFilter & { cursor?: string } = {}): Promise<UserPage> {
    const { email, limit, cursor } = filter;
    return this.#send({
      method: "GET",
      path: "/api/users",
      query: { email, limit, cursor },
      repeatable: true,
    });
  }

  /** All users, newest first, page by page as you go. */
  async *all(filter: Omit<UserFilter, "email"> = {}): AsyncGenerator<User> {
    let cursor: string | undefined;
    do {
      const page = await this.list({ limit: 100, ...filter, cursor });
      yield* page.users;
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
  }

  async findByEmail(email: string): Promise<User | null> {
    return (await this.list({ email, limit: 1 })).users[0] ?? null;
  }

  async get(userId: string): Promise<User> {
    return this.#send({
      method: "GET",
      path: path(userId),
      repeatable: true,
    });
  }

  /** Deletes the user and their personal data for good. */
  async delete(userId: string): Promise<void> {
    await this.#send({ method: "DELETE", path: path(userId) });
  }

  /**
   * Ends their sessions and keeps them out. Access tokens that you check
   * yourself stay valid until they expire, 15 minutes at most.
   */
  async block(userId: string): Promise<User> {
    return this.#send({ method: "POST", path: `${path(userId)}/block` });
  }

  async unblock(userId: string): Promise<User> {
    return this.#send({ method: "POST", path: `${path(userId)}/unblock` });
  }

  /** Where the user is signed in. */
  async listSessions(userId: string): Promise<UserSession[]> {
    const { sessions } = await this.#send<{ sessions: UserSession[] }>({
      method: "GET",
      path: `${path(userId)}/sessions`,
      repeatable: true,
    });
    return sessions;
  }

  async endSession(userId: string, sessionId: string): Promise<void> {
    await this.#send({
      method: "DELETE",
      path: `${path(userId)}/sessions/${known("Session", sessionId)}`,
    });
  }

  /** Signs the user out everywhere. Returns how many sessions ended. */
  async endAllSessions(userId: string): Promise<number> {
    const { ended } = await this.#send<{ ended: number }>({
      method: "DELETE",
      path: `${path(userId)}/sessions`,
    });
    return ended;
  }
}

const path = (userId: string) => `/api/users/${known("User", userId)}`;
