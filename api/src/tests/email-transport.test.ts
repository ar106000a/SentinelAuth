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
import {
  sendOtpEmail,
  sendSecurityNotice,
  type SecurityNotice,
} from "../services/email.service.js";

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

    await sendOtpEmail("user@example.com", "123456", "mfa_challenge", null);

    expect(SESv2Client).toHaveBeenCalledWith({ region: "ap-south-1" });
    expect(send).toHaveBeenCalledTimes(1);
    const { input } = send.mock.calls[0][0];
    expect(input.FromEmailAddress).toBe("SentinelAuth <no-reply@example.com>");
    expect(input.Destination).toEqual({ ToAddresses: ["user@example.com"] });
    expect(input.Content.Simple.Subject.Data).toBe(
      "Your SentinelAuth sign-in code"
    );
    expect(input.Content.Simple.Body.Html.Data).toContain("123456");
  });

  it.each([
    ["email_verification", "Confirm your email for Tom & Co"],
    ["password_reset", "Your code to reset your Tom & Co password"],
    ["mfa_challenge", "Your Tom & Co sign-in code"],
    ["mfa_change", "Your code to change your Tom & Co account"],
  ] as const)(
    "names the app its users signed up for: %s",
    async (purpose, subject) => {
      send.mockResolvedValue({ MessageId: "m-1" });

      await sendOtpEmail("user@example.com", "123456", purpose, "Tom & Co");

      const { Subject, Body } = send.mock.calls[0][0].input.Content.Simple;
      expect(Subject.Data).toBe(subject);
      // Says who sent it: people know the app, not us.
      expect(Body.Html.Data).toContain(
        "SentinelAuth handles sign-in for Tom &amp; Co"
      );
      expect(Body.Html.Data).not.toContain("Welcome to SentinelAuth");
    }
  );

  it("lets SES failures reach the caller", async () => {
    send.mockRejectedValue(new Error("MessageRejected"));

    await expect(
      sendOtpEmail("user@example.com", "123456", "email_verification", null)
    ).rejects.toThrow("MessageRejected");
  });

  it("only logs the code with the console transport", async () => {
    env.EMAIL_TRANSPORT = "console";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await sendOtpEmail("user@example.com", "654321", "password_reset", null);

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

describe("sendSecurityNotice", () => {
  const link = "https://dash.example.com/account-security#token";
  const notice = async (details: Partial<SecurityNotice>) => {
    send.mockReset().mockResolvedValue({ MessageId: "m-1" });
    Object.assign(env, {
      EMAIL_TRANSPORT: "ses",
      EMAIL_FROM: "no-reply@example.com",
      DASHBOARD_URL: "https://dash.example.com",
    });
    await sendSecurityNotice("user@example.com", {
      kind: "phone_replaced",
      appName: "Acme",
      at: new Date("2026-12-24T10:30:00Z"),
      ipAddress: "39.32.0.1",
      ...details,
    });
    const { Subject, Body } = send.mock.calls[0][0].input.Content.Simple;
    return { subject: Subject.Data as string, html: Body.Html.Data as string };
  };

  it("says what happened, when and from where, with the button", async () => {
    const { html } = await notice({ link });
    expect(html).toContain("your Acme account");
    expect(html).toContain("2026-12-24 10:30 UTC, from 39.32.0.1");
    expect(html).toContain(`<a href="${link}">This wasn't me</a>`);
  });

  it("names our own dashboard for customers", async () => {
    const { html } = await notice({ kind: "two_factor_off", appName: null });
    expect(html).toContain("your SentinelAuth dashboard account");
    expect(html).toContain("https://dash.example.com/contact");
  });

  it("doesn't let an app's name put markup in the email", async () => {
    const { html } = await notice({ appName: "<img src=x>" });
    expect(html).not.toContain("<img");
  });

  it("warns when the last code is gone", async () => {
    const used = { kind: "recovery_code_used" } as const;
    expect((await notice({ ...used, codesLeft: 3 })).html).toContain("3 left");
    expect((await notice({ ...used, codesLeft: 0 })).html).toContain(
      "your last one"
    );
  });
});
