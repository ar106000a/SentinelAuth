import z from "zod";
import { emailSchema, enteredPasswordSchema } from "./fields";

export const loginSchema = z.object({
  adminEmail: emailSchema,
  password: enteredPasswordSchema,
});
