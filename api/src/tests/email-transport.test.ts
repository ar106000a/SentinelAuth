import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { send, env } = vi.hoisted(() => ({
  send: vi.fn(),
  env: {} as Record<string, unknown>,
}));

vi.mock("@aws-sdk/client-sesv2", () => ({
  SESv2Client: vi.fn(function (this: unknown, config: unknown) {
    return { config, send };
  }),
  SendEmailCommand: vi.fn(function (this: unknown, input: unknown) {
    return { input };
  }),
}));
vi.mock("../config/env.js", () => ({ env }));

import { SESv2Client } from "@aws-sdk/client-sesv2";
import { sendOtpEmail } from "../services/email.service.js";

describe("sendOtpEmail", () => {
  beforeEach(() => {
    send.mockReset();
    Object.assign(env, {
      EMAIL_TRANSPORT: "ses",
      EMAIL_FROM: "no-reply@example.com",
      AWS_REGION: "ap-south-1",
    });
  });

  it("sends through SES from the configured address", async () => {
    send.mockResolvedValue({ MessageId: "m-1" });

    await sendOtpEmail("user@example.com", "123456", "mfa_challenge");

    expect(SESv2Client).toHaveBeenCalledWith({ region: "ap-south-1" });
    expect(send).toHaveBeenCalledTimes(1);
    const { input } = send.mock.calls[0][0];
    expect(input.FromEmailAddress).toBe("SentinelAuth <no-reply@example.com>");
    expect(input.Destination).toEqual({ ToAddresses: ["user@example.com"] });
    expect(input.Content.Simple.Subject.Data).toBe(
      "Your SentinelAuth login code"
    );
    expect(input.Content.Simple.Body.Html.Data).toContain("123456");
  });

  it("lets SES failures reach the caller", async () => {
    send.mockRejectedValue(new Error("MessageRejected"));

    await expect(
      sendOtpEmail("user@example.com", "123456", "email_verification")
    ).rejects.toThrow("MessageRejected");
  });

  it("only logs the code with the console transport", async () => {
    env.EMAIL_TRANSPORT = "console";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await sendOtpEmail("user@example.com", "654321", "password_reset");

    expect(send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("654321"));
    warn.mockRestore();
  });
});

describe("email settings validation", () => {
  const production = {
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://owner:pw@db:5432/app",
    DATABASE_APP_URL: "postgresql://app_user:pw@db:5432/app",
    REDIS_URL: "redis://redis:6379",
    JWT_REFRESH_SECRET: "a".repeat(64),
    COOKIE_SECRET: "b".repeat(64),
    MASTER_ENCRYPTION_KEY: "0".repeat(64),
    REFRESH_SUCCESSOR_ENC_KEY: "c".repeat(64),
    EDGE_CNAME_TARGET: "api.example.com",
    EDGE_SHARED_SECRET: "",
    DEV_SKIP_DOMAIN_CHECKS: "false",
    // Blank, as docker compose passes unused settings.
    GMAIL_CLIENT_ID: "",
    GMAIL_CLIENT_SECRET: "",
    GMAIL_REFRESH_TOKEN: "",
    GMAIL_SENDER: "",
  };

  async function loadEnv(vars: Record<string, string>) {
    vi.resetModules();
    vi.doUnmock("../config/env.js");
    for (const [k, v] of Object.entries({ ...production, ...vars })) {
      vi.stubEnv(k, v);
    }
    return (await import("../config/env.js")).env;
  }

  let exit: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code})`);
    }) as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("accepts SES with blank Gmail settings", async () => {
    const loaded = await loadEnv({
      EMAIL_TRANSPORT: "ses",
      EMAIL_FROM: "no-reply@example.com",
      AWS_REGION: "ap-south-1",
    });

    expect(loaded.EMAIL_TRANSPORT).toBe("ses");
    expect(loaded.EMAIL_FROM).toBe("no-reply@example.com");
    expect(loaded.GMAIL_CLIENT_ID).toBeUndefined();
    expect(exit).not.toHaveBeenCalled();
  });

  it("refuses SES without a From address", async () => {
    await expect(
      loadEnv({
        EMAIL_TRANSPORT: "ses",
        EMAIL_FROM: "",
        AWS_REGION: "ap-south-1",
      })
    ).rejects.toThrow("process.exit(1)");
  });

  it("still requires the Gmail settings when Gmail is the transport", async () => {
    await expect(
      loadEnv({ EMAIL_TRANSPORT: "gmail", EMAIL_FROM: "", AWS_REGION: "" })
    ).rejects.toThrow("process.exit(1)");
  });

  it("defaults to Gmail in production when the transport is blank", async () => {
    await expect(
      loadEnv({ EMAIL_TRANSPORT: "", EMAIL_FROM: "", AWS_REGION: "" })
    ).rejects.toThrow("process.exit(1)");
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("EMAIL_TRANSPORT=gmail requires")
    );
  });
});
