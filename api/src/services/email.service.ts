import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { google } from "googleapis";
import { env } from "../config/env.js";

let sesClient: SESv2Client | null = null;

// Credentials come from the default AWS chain: on EC2, the instance role
// (IMDSv2, hop limit 2 so containers can reach it). No keys in the env file.
function getSesClient(): SESv2Client {
  sesClient ??= new SESv2Client({ region: env.AWS_REGION });
  return sesClient;
}

function createGmailClient() {
  const oauth2Client = new google.auth.OAuth2(
    env.GMAIL_CLIENT_ID,
    env.GMAIL_CLIENT_SECRET
  );

  oauth2Client.setCredentials({
    refresh_token: env.GMAIL_REFRESH_TOKEN,
  });

  return google.gmail({ version: "v1", auth: oauth2Client });
}

function buildEmailRaw(to: string, subject: string, body: string): string {
  const message = [
    `From: SentinelAuth <${env.GMAIL_SENDER}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/html; charset=utf-8`,
    ``,
    body,
  ].join("\n");

  return Buffer.from(message)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function sendOtpEmail(
  to: string,
  otp: string,
  purpose: "email_verification" | "password_reset" | "mfa_challenge"
): Promise<void> {
  const subjects: Record<typeof purpose, string> = {
    email_verification: "Verify your SentinelAuth account",
    password_reset: "Reset your SentinelAuth password",
    mfa_challenge: "Your SentinelAuth login code",
  };

  const bodies: Record<typeof purpose, string> = {
    email_verification: `
      <h2>Welcome to SentinelAuth</h2>
      <p>Your verification code is:</p>
      <h1 style="letter-spacing:8px;font-size:36px">${otp}</h1>
      <p>This code expires in 10 minutes.</p>
      <p>If you did not register for SentinelAuth, ignore this email.</p>
    `,
    password_reset: `
      <h2>Password Reset</h2>
      <p>Your password reset code is:</p>
      <h1 style="letter-spacing:8px;font-size:36px">${otp}</h1>
      <p>This code expires in 10 minutes.</p>
    `,
    mfa_challenge: `
      <h2>Login Verification</h2>
      <p>Your login verification code is:</p>
      <h1 style="letter-spacing:8px;font-size:36px">${otp}</h1>
      <p>This code expires in 10 minutes.</p>
      <p>If you did not attempt to log in, contact your administrator immediately.</p>
    `,
  };

  await deliver(
    to,
    subjects[purpose],
    bodies[purpose],
    `${purpose} code for ${to}: ${otp}`
  );
}

/** Tells a user that Google sign-in was linked to their existing account. */
export async function sendGoogleLinkedEmail(
  to: string,
  appName: string
): Promise<void> {
  const subject = "Google sign-in was added to your account";
  const body = `
      <h2>Google sign-in added</h2>
      <p>You can now sign in to ${escapeHtml(appName)} with your Google account (${escapeHtml(to)}).</p>
      <p>If this wasn't you, reset your password and contact the app's support.</p>
    `;
  await deliver(to, subject, body, `google linked notice for ${to}`);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function deliver(
  to: string,
  subject: string,
  body: string,
  consoleSummary: string
): Promise<void> {
  if (env.EMAIL_TRANSPORT === "console") {
    // Local development / offline demo: show the email in the API log.
    // env.ts refuses this transport when NODE_ENV=production.
    console.warn(
      `[email:console] ${consoleSummary} (set EMAIL_TRANSPORT=gmail to send real email)`
    );
    return;
  }

  if (env.EMAIL_TRANSPORT === "ses") {
    await getSesClient().send(
      new SendEmailCommand({
        FromEmailAddress: `SentinelAuth <${env.EMAIL_FROM}>`,
        Destination: { ToAddresses: [to] },
        Content: {
          Simple: {
            Subject: { Data: subject, Charset: "UTF-8" },
            Body: { Html: { Data: body, Charset: "UTF-8" } },
          },
        },
      })
    );
    return;
  }

  const gmail = createGmailClient();
  const raw = buildEmailRaw(to, subject, body);

  await gmail.users.messages.send({
    userId: "me",
    requestBody: { raw },
  });
}
