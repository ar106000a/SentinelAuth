import { and, desc, eq, sql } from "drizzle-orm";
import { adminDb } from "../db";
import { riskLogs, users } from "../db/schema";
import { logEvent, type Visitor } from "./account";
import { auditLogWhere, type AuditLogConditions } from "./audit-log.service";

/** The dashboard says so when there is more. Keep the two the same. */
export const MAX_EXPORTED_ROWS = 50_000;
const BATCH = 1000;

const COLUMNS = [
  "time",
  "event",
  "user_email",
  "risk_score",
  "mfa",
  "ip_address",
  "latitude",
  "longitude",
  "user_agent",
  "details",
  "id",
];

/**
 * The customer's events that match, the latest first, as the parts of a CSV
 * file. Reads a batch at a time, so a long log never sits in memory and no
 * database connection is held while a slow browser downloads.
 */
export async function* auditLogCsv(
  tenantId: string,
  filters: AuditLogConditions,
  { batch = BATCH, maxRows = MAX_EXPORTED_ROWS } = {}
): AsyncGenerator<string> {
  yield line(COLUMNS);

  const matching = auditLogWhere(tenantId, filters);
  let left = maxRows;
  let lastId: string | null = null;
  while (left > 0) {
    const rows = await adminDb
      .select({
        id: riskLogs.id,
        createdAt: riskLogs.createdAt,
        eventType: riskLogs.eventType,
        email: users.email,
        riskScore: riskLogs.riskScore,
        mfa: riskLogs.mfaTriggered,
        ip: riskLogs.ipAddress,
        lat: riskLogs.geoLat,
        lng: riskLogs.geoLng,
        userAgent: riskLogs.userAgent,
        features: riskLogs.features,
      })
      .from(riskLogs)
      .leftJoin(users, eq(riskLogs.userId, users.id))
      .where(
        and(
          matching,
          // Compared in the database: a Date would lose the microseconds.
          lastId === null
            ? undefined
            : sql`(${riskLogs.createdAt}, ${riskLogs.id}) < (SELECT created_at, id FROM risk_logs WHERE id = ${lastId})`
        )
      )
      .orderBy(desc(riskLogs.createdAt), desc(riskLogs.id))
      .limit(Math.min(batch, left));
    if (rows.length === 0) return;

    yield rows
      .map((r) =>
        line([
          r.createdAt.toISOString(),
          r.eventType,
          notAFormula(r.email),
          r.riskScore,
          r.mfa,
          r.ip,
          r.lat,
          r.lng,
          notAFormula(r.userAgent),
          r.features && JSON.stringify(r.features),
          r.id,
        ])
      )
      .join("");
    left -= rows.length;
    lastId = rows[rows.length - 1].id;
  }
}

/** The file leaves our hands with personal data in it, so its making is logged. */
export const logAuditExport = (tenantId: string, visitor: Visitor) =>
  logEvent(adminDb, { tenantId, userId: null }, "audit_exported", visitor);

/** Visitors choose this text, and spreadsheets run cells that start so. */
const notAFormula = (text: string | null) =>
  text && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;

type Cell = string | number | boolean | null;

function line(cells: Cell[]): string {
  const quoted = cells.map((cell) => {
    const text = cell === null ? "" : String(cell);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  });
  return `${quoted.join(",")}\r\n`;
}
