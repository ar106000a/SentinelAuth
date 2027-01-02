/** What a customer's own server reads about its users, with the secret key. */
import { and, desc, eq, sql } from "drizzle-orm";
import { adminDb } from "../db";
import { users } from "../db/schema";
import { NotFoundError } from "../utils/error";
import { isUuid } from "../utils/sql";
import {
  writeCursor,
  type UsersQuery,
} from "../validators/users-api.validator";

/** A public contract: SDKs and the docs describe it. Only ever add fields. */
const publicFields = {
  id: users.id,
  email: users.email,
  isVerified: users.isVerified,
  mfaEnabled: users.mfaEnabled,
  /** The app's team keeps them out. */
  blocked: sql<boolean>`${users.blockedAt} IS NOT NULL`,
  /** The user reported a change that wasn't theirs. */
  frozen: sql<boolean>`${users.frozenAt} IS NOT NULL`,
  lastLoginAt: users.lastLoginAt,
  createdAt: users.createdAt,
};

export interface ApiUser {
  id: string;
  email: string;
  isVerified: boolean;
  mfaEnabled: boolean;
  blocked: boolean;
  frozen: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export async function getUser(
  tenantId: string,
  userId: string
): Promise<ApiUser> {
  if (!isUuid(userId)) throw new NotFoundError("User");
  const [user] = await adminDb
    .select(publicFields)
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);
  if (!user) throw new NotFoundError("User");
  return user;
}

/** Newest first. A cursor, because pages by number shift as users sign up. */
export async function listUsers(
  tenantId: string,
  { email, limit, cursor }: UsersQuery
): Promise<{ users: ApiUser[]; nextCursor: string | null }> {
  const rows = await adminDb
    .select({ ...publicFields, exactly: sql<string>`${users.createdAt}::text` })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        email === undefined ? undefined : eq(users.email, email),
        cursor &&
          sql`(${users.createdAt}, ${users.id}) < (${cursor.createdAt}::timestamp, ${cursor.id}::uuid)`
      )
    )
    .orderBy(desc(users.createdAt), desc(users.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    users: page.map(({ exactly: _, ...user }) => user),
    nextCursor:
      rows.length > limit && last
        ? writeCursor({ createdAt: last.exactly, id: last.id })
        : null,
  };
}
