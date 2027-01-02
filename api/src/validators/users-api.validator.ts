import { z } from "zod";
import { emailSchema } from "./fields";

/** Where the next page starts: after this user. */
export interface UserCursor {
  /** As the database writes it: a Date would lose the microseconds. */
  createdAt: string;
  id: string;
}

export const writeCursor = ({ createdAt, id }: UserCursor): string =>
  Buffer.from(`${createdAt}|${id}`).toString("base64url");

const CURSOR =
  /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)\|([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

const cursorSchema = z.string().transform((text, ctx): UserCursor => {
  const match = CURSOR.exec(Buffer.from(text, "base64url").toString("utf8"));
  if (!match || Number.isNaN(Date.parse(`${match[1].replace(" ", "T")}Z`))) {
    ctx.addIssue({
      code: "custom",
      message: "cursor must be the nextCursor of the page before",
    });
    return z.NEVER;
  }
  return { createdAt: match[1], id: match[2] };
});

const LIMIT_HELP = "limit must be a whole number from 1 to 100";

export const usersQuerySchema = z.object({
  email: emailSchema.optional(),
  limit: z.coerce
    .number(LIMIT_HELP)
    .int(LIMIT_HELP)
    .min(1, LIMIT_HELP)
    .max(100, LIMIT_HELP)
    .default(20),
  cursor: cursorSchema.optional(),
});

export type UsersQuery = z.output<typeof usersQuerySchema>;
