import { z } from "zod";
import { ACCOUNT_STATES } from "../services/owner.service";

export const accountListQuerySchema = z.object({
  search: z.string().trim().max(254).optional(),
  status: z.enum(ACCOUNT_STATES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const ownerCodeSchema = z.object({
  code: z
    .string("Enter the code from your authenticator app.")
    .regex(/^\d{6}$/, "Enter the 6 digits from your authenticator app."),
});
