/**
 * Counts how often our own website and its documentation are opened. No cookies, and nothing is kept
 * about who came: to tell visitors apart, their address and browser go into a
 * Redis HyperLogLog, which can say about how many different ones it has seen
 * but not which. It is gone after two days; the database gets the totals.
 */
import { and, desc, gte, lte, ne, sql } from "drizzle-orm";
import { adminDb } from "../db";
import { siteVisits } from "../db/schema";
import { redis } from "../lib/redis";

const DAY = 24 * 60 * 60 * 1000;
const DAYS_SHOWN = 30;
const TOP_PAGES = 10;
const WHOLE_SITE = "";

/** docs-site, each below /docs. Its API reference counts as one page. */
export const DOCS_PAGES = [
  "/docs",
  "/docs/api",
  "/docs/app/expo",
  "/docs/app/javascript",
  "/docs/app/nextjs",
  "/docs/app/react",
  "/docs/app/styling",
  "/docs/backend/aspnet-core",
  "/docs/backend/node",
  "/docs/backend/python",
  "/docs/backend/spring-boot",
  "/docs/backend/users",
  "/docs/backend/verify-tokens",
  "/docs/guides/bot-check",
  "/docs/guides/custom-domain",
  "/docs/guides/edge-cases",
  "/docs/guides/google",
  "/docs/guides/passwords-and-sessions",
  "/docs/guides/risk-check",
  "/docs/guides/two-factor",
  "/docs/guides/webhooks",
  "/docs/how-it-works",
  "/docs/quickstart",
  "/docs/reference/errors",
  "/docs/reference/limits",
  "/docs/reference/tokens",
];

const PAGES = new Set([
  ...DOCS_PAGES,
  "/",
  "/pricing",
  "/about",
  "/contact",
  "/privacy",
  "/terms",
  "/refunds",
  "/login",
  "/register",
]);

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor/i;

const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

export async function countVisit(
  page: unknown,
  ip: string | null | undefined,
  userAgent: string | null | undefined
): Promise<void> {
  if (typeof page !== "string" || !PAGES.has(page)) return;
  if (!userAgent || BOT.test(userAgent)) return;

  const day = isoDay(new Date());
  for (const counted of [page, WHOLE_SITE]) {
    const key = `visitors:${day}:${counted}`;
    await redis.pfadd(key, `${ip ?? ""} ${userAgent}`);
    await redis.expire(key, (2 * DAY) / 1000);
    const visitors = await redis.pfcount(key);
    await adminDb
      .insert(siteVisits)
      .values({ day, page: counted, views: 1, visitors })
      .onConflictDoUpdate({
        target: [siteVisits.day, siteVisits.page],
        set: {
          views: sql`${siteVisits.views} + 1`,
          visitors: sql`GREATEST(${siteVisits.visitors}, ${visitors})`,
        },
      });
  }
}

export interface Visits {
  /** The last 30 days, oldest first. Days are UTC. */
  days: { day: string; views: number; visitors: number }[];
  pages: { page: string; views: number }[];
}

export async function getVisits(now = new Date()): Promise<Visits> {
  const days = Array.from({ length: DAYS_SHOWN }, (_, i) =>
    isoDay(new Date(now.getTime() - (DAYS_SHOWN - 1 - i) * DAY))
  );
  const shown = and(
    gte(siteVisits.day, days[0]),
    lte(siteVisits.day, days[days.length - 1])
  );
  const totals = await adminDb
    .select()
    .from(siteVisits)
    .where(and(shown, sql`${siteVisits.page} = ${WHOLE_SITE}`));
  const views = sql<number>`sum(${siteVisits.views})::int`;
  const pages = await adminDb
    .select({ page: siteVisits.page, views })
    .from(siteVisits)
    .where(and(shown, ne(siteVisits.page, WHOLE_SITE)))
    .groupBy(siteVisits.page)
    .orderBy(desc(views), siteVisits.page)
    .limit(TOP_PAGES);

  const byDay = new Map(totals.map((t) => [t.day, t]));
  return {
    days: days.map((day) => ({
      day,
      views: byDay.get(day)?.views ?? 0,
      visitors: byDay.get(day)?.visitors ?? 0,
    })),
    pages,
  };
}
