// A customer's server that uses the risk check API.
import { randomUUID } from "crypto";
import { sql } from "drizzle-orm";
import app from "../../index.js";
import { adminDb } from "../../db/index.js";
import { seedTenant } from "./seed.js";

export const PAKISTAN = "39.32.0.1";
export const BRITAIN = "81.2.69.142";
export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

export interface Answer {
  id: string | null;
  score: number | null;
  status: string;
  signals: string[];
  history: string;
  missing: string[];
  modelVersion: string | null;
}

export async function riskApp() {
  const adminEmail = `risk-${randomUUID()}@test.com`;
  const { tenant, rawSecret, publishableKey } = await seedTenant({
    adminEmail,
  });

  const post = async (
    path: string,
    body: unknown,
    headers: Record<string, string> = {}
  ): Promise<Response> =>
    app.fetch(
      new Request(`http://localhost/api/risk${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawSecret}`,
          "Content-Type": "application/json",
          ...headers,
        },
        body: JSON.stringify(body),
      })
    );

  /** A check that must succeed. */
  const check = async (
    fields: Record<string, unknown> = {},
    headers: Record<string, string> = {}
  ): Promise<Answer> => {
    const res = await post(
      "/checks",
      {
        userId: "user_1",
        deviceId: "laptop-0123456789abcdef",
        ip: PAKISTAN,
        ...fields,
      },
      headers
    );
    const body = (await res.json()) as { data: Answer };
    if (res.status !== 200) throw new Error(JSON.stringify(body));
    return body.data;
  };

  const outcome = (id: string | null, value: string) =>
    post(`/checks/${id}/outcome`, { outcome: value });

  /** As if everything so far had happened this much earlier. */
  const timePasses = (ms: number) =>
    adminDb.execute(
      sql`UPDATE risk_checks SET created_at = created_at - make_interval(secs => ${ms / 1000}) WHERE tenant_id = ${tenant.id}`
    );

  /** A user who signed in at this hour on each of the last days. */
  const usualSignIns = async (
    count: number,
    fields: Record<string, unknown> = {}
  ) => {
    for (let i = 0; i < count; i++) {
      await check({ completed: true, ...fields });
      await timePasses(DAY);
    }
  };

  return {
    id: tenant.id,
    adminEmail,
    secret: rawSecret,
    publishable: publishableKey,
    post,
    check,
    outcome,
    timePasses,
    usualSignIns,
  };
}

export type RiskApp = Awaited<ReturnType<typeof riskApp>>;
