import { date, integer, pgTable, primaryKey, text } from "drizzle-orm/pg-core";

/**
 * How often each page of our own website was opened, per UTC day. Totals only:
 * nothing here says who visited. An empty page is the whole website.
 */
export const siteVisits = pgTable(
  "site_visits",
  {
    day: date("day").notNull(),
    page: text("page").notNull(),
    views: integer("views").notNull().default(0),
    visitors: integer("visitors").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.page] })]
);
