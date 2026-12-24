import { and, desc, eq, ilike, sql } from "drizzle-orm";
import { riskLogs, users } from "../db/schema";
import { adminDb } from "../db";
import { resetLoginLimits } from "../lib/account-limits";
import { escapeLike, isUuid } from "../utils/sql";
import { NotFoundError } from "../utils/error";

//List users
export interface UserListFeatures {
  search?: string;
  page: number;
  limit: number;
}
export interface UserListEntry {
  id: string;
  email: string;
  isVerified: boolean;
  mfaEnabled: boolean;
  lastLoginAt: Date | null;
  lastLoginIp: string | null;
  createdAt: Date;
}
export interface UserListPage {
  entries: UserListEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export async function listTenantUsers(
  tenantId: string,
  filters: UserListFeatures
): Promise<UserListPage> {
  const { search, page, limit } = filters;
  const offset = (page - 1) * limit;

  const conditions = [eq(users.tenantId, tenantId)];
  if (search) {
    conditions.push(ilike(users.email, `%${escapeLike(search)}%`));
  }
  const where = and(...conditions);
  const entries = await adminDb
    .select({
      id: users.id,
      email: users.email,
      isVerified: users.isVerified,
      mfaEnabled: users.mfaEnabled,
      lastLoginAt: users.lastLoginAt,
      lastLoginIp: users.lastLoginIp,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt))
    .limit(limit)
    .offset(offset);

  const [{ count }] = await adminDb
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(where);

  return {
    entries,
    total: count,
    page,
    limit,
    totalPages: Math.ceil(count / limit),
  };
}

//Deleting user
export interface GdprDeleteResult {
  userId: string;
  message: string;
}
export async function gdprDeleteUser(
  tenantId: string,
  userId: string
): Promise<GdprDeleteResult> {
  if (!isUuid(userId)) throw new NotFoundError("User");

  const email = await adminDb.transaction(async (tx) => {
    const belongsToUser = and(
      eq(users.id, userId),
      eq(users.tenantId, tenantId)
    );
    // Locked first: a sign-in that is being finished right now waits, and is
    // then refused, so it can't leave anything behind.
    const [user] = await tx
      .select({ email: users.email })
      .from(users)
      .where(belongsToUser)
      .limit(1)
      .for("update");
    if (!user) throw new NotFoundError("User");

    // What happened stays in the tenant's security history. Who it was, from
    // where and with which browser does not.
    await tx
      .update(riskLogs)
      .set({
        userId: null,
        ipAddress: null,
        userAgent: null,
        fingerprint: null,
        geoLat: null,
        geoLng: null,
        features: null,
      })
      .where(and(eq(riskLogs.userId, userId), eq(riskLogs.tenantId, tenantId)));

    // Sessions, codes, devices and linked Google accounts go with the user.
    await tx.delete(users).where(belongsToUser);

    await tx.insert(riskLogs).values({
      tenantId,
      userId: null,
      eventType: "gdpr_user_deleted",
      mfaTriggered: false,
    });
    return user.email;
  });
  // Where they signed in from.
  await resetLoginLimits({ to: tenantId, email });

  return {
    userId,
    message: "The user and their personal data were permanently deleted.",
  };
}
