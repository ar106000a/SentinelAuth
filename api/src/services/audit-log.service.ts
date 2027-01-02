import {
  and,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  like,
  lte,
  sql,
  type SQL,
} from "drizzle-orm";
import { riskLogs, users } from "../db/schema";
import { adminDb } from "../db";
import { escapeLike } from "../utils/sql";

export interface AuditLogConditions {
  eventType?: string[];
  fromDate?: Date;
  toDate?: Date;
  user?: string;
  ip?: string;
  minRisk?: number;
  mfa?: boolean;
}
export interface AuditLogFilters extends AuditLogConditions {
  page: number;
  limit: number;
}
export interface AuditLogEntry {
  id: string;
  eventType: string;
  mfaTriggered: boolean;
  riskScore: number | null;
  ipAddress: string | null;
  userAgent: string | null;
  fingerprint: string | null;
  geoLat: string | null;
  geoLng: string | null;
  features: Record<string, number> | null;
  userEmail: string | null;
  createdAt: Date;
}

export interface AuditLogPage {
  entries: AuditLogEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/** The tenant's own events that match. Needs `users` joined. */
export function auditLogWhere(
  tenantId: string,
  filters: AuditLogConditions
): SQL | undefined {
  const { eventType, fromDate, toDate, user, ip, minRisk, mfa } = filters;
  const conditions = [eq(riskLogs.tenantId, tenantId)];
  if (eventType && eventType.length > 0) {
    conditions.push(inArray(riskLogs.eventType, eventType));
  }
  if (user) {
    conditions.push(ilike(users.email, `%${escapeLike(user)}%`));
  }
  if (ip) {
    conditions.push(like(riskLogs.ipAddress, `${escapeLike(ip)}%`));
  }
  if (minRisk !== undefined) {
    conditions.push(gte(riskLogs.riskScore, minRisk));
  }
  if (mfa !== undefined) {
    conditions.push(eq(riskLogs.mfaTriggered, mfa));
  }
  if (fromDate) {
    conditions.push(gte(riskLogs.createdAt, fromDate));
  }
  if (toDate) {
    conditions.push(lte(riskLogs.createdAt, toDate));
  }
  return and(...conditions);
}

export async function getAuditLogs(
  tenantId: string,
  filters: AuditLogFilters
): Promise<AuditLogPage> {
  const { page, limit } = filters;
  const where = auditLogWhere(tenantId, filters);
  const offset = (page - 1) * limit;

  //Fetching page results
  const entries = await adminDb
    .select({
      id: riskLogs.id,
      eventType: riskLogs.eventType,
      riskScore: riskLogs.riskScore,
      mfaTriggered: riskLogs.mfaTriggered,
      ipAddress: riskLogs.ipAddress,
      userAgent: riskLogs.userAgent,
      fingerprint: riskLogs.fingerprint,
      geoLat: riskLogs.geoLat,
      geoLng: riskLogs.geoLng,
      features: riskLogs.features,
      userEmail: users.email,
      createdAt: riskLogs.createdAt,
    })
    .from(riskLogs)
    .leftJoin(users, eq(riskLogs.userId, users.id))
    .where(where)
    .orderBy(desc(riskLogs.createdAt))
    .limit(limit)
    .offset(offset);

  const [{ count }] = await adminDb
    .select({ count: sql<number>`count(*)::int` })
    .from(riskLogs)
    .leftJoin(users, eq(riskLogs.userId, users.id))
    .where(where);

  return {
    entries: entries as AuditLogEntry[],
    total: count,
    page,
    limit,
    totalPages: Math.ceil(count / limit),
  };
}

/** Event types this tenant has logged, with counts, most frequent first. */
export async function getAuditEventTypes(
  tenantId: string
): Promise<{ eventType: string; count: number }[]> {
  return adminDb
    .select({
      eventType: riskLogs.eventType,
      count: sql<number>`count(*)::int`,
    })
    .from(riskLogs)
    .where(eq(riskLogs.tenantId, tenantId))
    .groupBy(riskLogs.eventType)
    .orderBy(desc(sql`count(*)`));
}
