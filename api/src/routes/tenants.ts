import { Hono } from "hono";
import {
  registerTenantSchema,
  tenantForgotPasswordSchema,
  tenantResetPasswordSchema,
  verifyEmailSchema,
} from "../validators/tenant.validator";
import { registerTenant, verifyTenantEmail } from "../services/tenant.service";
import { successResponse } from "../utils/response";
import { ValidationError } from "../utils/error";
import {
  tenantForgotPassword,
  tenantResetPassword,
} from "../services/tenant-auth.service";
import { clientIp } from "../lib/client-ip";
import { countAttempt } from "../lib/credential-stuffing";
import {
  customerCodeGuard,
  customerCodeSource,
} from "../middleware/credential-stuffing";
import { customerSignUpRateLimit } from "../middleware/rate-limit";
import { getTenantJwks } from "../services/key-rotation.service";
import { getOwnSiteKey } from "../services/bot-check.service";

const tenants = new Hono();

// Public: the tenant's signing keys for verifying access tokens on a backend.
// Plain JWKS JSON (no success envelope), because JWT libraries expect it.
tenants.get("/:tenantId/.well-known/jwks.json", async (c) => {
  const jwks = await getTenantJwks(c.req.param("tenantId"));
  c.header("Cache-Control", "public, max-age=300");
  return c.json(jwks);
});

// What the sign-up page needs for the bot check. Null: it is off.
tenants.get("/sign-up-check", (c) =>
  successResponse(c, { turnstileSiteKey: getOwnSiteKey() }, 200)
);

tenants.post("/register", customerSignUpRateLimit, async (c) => {
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request must be a valid JSON");
  });
  const parsed = registerTenantSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }

  const result = await registerTenant(parsed.data);
  return successResponse(c, result, 201);
});

tenants.post("/verify-email", customerCodeGuard, async (c) => {
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be a valid json");
  });

  const parsed = verifyEmailSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  const result = await countAttempt(
    customerCodeSource(c),
    parsed.data.adminEmail,
    () => verifyTenantEmail(parsed.data)
  );
  return successResponse(c, {
    ...result,
    message:
      "Email verified. Store your secret key securely- it will not be shown again.",
  });
});

tenants.post("/forgot-password", async (c) => {
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be valid JSON");
  });

  const parsed = tenantForgotPasswordSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }

  // Always return 200 — never reveal if email exists
  await tenantForgotPassword(parsed.data.adminEmail);

  return successResponse(
    c,
    { message: "If this email is registered, a reset code has been sent." },
    200
  );
});

tenants.post("/reset-password", customerCodeGuard, async (c) => {
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be valid JSON");
  });

  //attaining ip address
  const ip = clientIp(c);

  const parsed = tenantResetPasswordSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }

  await countAttempt(customerCodeSource(c), parsed.data.adminEmail, () =>
    tenantResetPassword(parsed.data, ip ?? undefined)
  );

  return successResponse(
    c,
    {
      message:
        "Password reset successfully. Please log in with your new password.",
    },
    200
  );
});
export default tenants;
