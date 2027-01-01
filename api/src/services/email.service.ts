import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { google } from "googleapis";
import { env } from "../config/env.js";
import { EMAIL_CEILING_FACTOR, EXTRA_EMAILS, PLANS } from "../config/plans.js";
import type { PlanId } from "../db/schema/index.js";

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

/** `appName`: whose user this is. Null for a customer's own dashboard login. */
export async function sendOtpEmail(
  to: string,
  otp: string,
  purpose:
    | "email_verification"
    | "password_reset"
    | "mfa_challenge"
    | "mfa_change",
  appName: string | null
): Promise<void> {
  const app = appName ?? "SentinelAuth";
  const support =
    appName === null
      ? `contact us at ${env.DASHBOARD_URL}/contact`
      : `contact ${app}'s support`;

  const texts: Record<
    typeof purpose,
    { subject: string; heading: string; before: string; after: string }
  > = {
    email_verification: {
      subject: `Confirm your email for ${app}`,
      heading: `Welcome to ${app}`,
      before: "Your verification code is:",
      after: `If you didn't sign up for ${app}, ignore this email.`,
    },
    password_reset: {
      subject: `Your code to reset your ${app} password`,
      heading: "Reset your password",
      before: `Enter this code to choose a new password for your ${app} account:`,
      after: "If you didn't ask for this, ignore this email.",
    },
    mfa_challenge: {
      subject: `Your ${app} sign-in code`,
      heading: `Sign in to ${app}`,
      before: "Your sign-in code is:",
      after: `If this wasn't you, someone may know your password: reset it now with "Forgot password?", and ${support}.`,
    },
    mfa_change: {
      subject: `Your code to change your ${app} account`,
      heading: `Changing your ${app} account`,
      before: "Enter this code to confirm that it's you:",
      after: `If this wasn't you, someone is signed in to your account. Don't share the code, and ${support}.`,
    },
  };

  const { subject, heading, before, after } = texts[purpose];
  const body = [
    `<h2>${escapeHtml(heading)}</h2>`,
    `<p>${escapeHtml(before)}</p>`,
    `<h1 style="letter-spacing:8px;font-size:36px">${otp}</h1>`,
    "<p>This code expires in 10 minutes.</p>",
    `<p>${escapeHtml(after)}</p>`,
    sentFor(appName),
  ].join("");
  await deliver(to, subject, body, `${purpose} code for ${to}: ${otp}`);
}

/** People know the app, not us, and the sender's address is ours. */
const sentFor = (appName: string | null): string =>
  appName === null
    ? ""
    : `<p style="color:#6b7280;font-size:13px">SentinelAuth handles sign-in for ${escapeHtml(appName)}, and sent this email.</p>`;

export interface SecurityNotice {
  kind:
    | "password_changed"
    | "two_factor_on"
    | "two_factor_off"
    | "codes_renewed"
    | "recovery_code_used"
    | "phone_replacing"
    | "phone_replaced"
    | "two_factor_reset"
    | "reset_requested";
  /** The app the account is in. Null: SentinelAuth's own dashboard. */
  appName: string | null;
  at: Date;
  ipAddress: string | null;
  /** The page with the "This wasn't me" (or "Cancel") button. */
  link?: string;
  codesLeft?: number;
  /** two_factor_reset: the old password doesn't work any more either. */
  needsNewPassword?: boolean;
}

/** Tells the owner of an account that something about its security changed. */
export async function sendSecurityNotice(
  to: string,
  notice: SecurityNotice
): Promise<void> {
  const { kind, appName, at, ipAddress, link, codesLeft } = notice;
  const account =
    appName === null
      ? "your SentinelAuth dashboard account"
      : `your ${appName} account`;
  const support =
    appName === null
      ? `contact us at ${env.DASHBOARD_URL}/contact`
      : `contact ${appName}'s support`;
  const resetPassword = `If this wasn't you, someone knows your password: reset it now with "Forgot password?", which also signs everyone out, and ${support}.`;
  const freeze =
    "If this wasn't you, use this link within 72 hours. It freezes the account for everyone until a person has checked who it belongs to.";

  const left =
    codesLeft === 0
      ? "That was your last one. Make new ones in your account's security settings, or you can't sign in if you lose your phone."
      : `You have ${codesLeft} left.`;

  const texts: Record<
    SecurityNotice["kind"],
    { subject: string; text: string[]; button?: string }
  > = {
    password_changed: {
      subject: "Your password was changed",
      text: [
        `The password of ${account} was changed, and every other device was signed out.`,
        resetPassword,
      ],
    },
    two_factor_on: {
      subject: "Two-factor authentication is on",
      text: [
        `Two-factor authentication was turned on for ${account}. Signing in now takes a code from your authenticator app.`,
        "Keep your recovery codes somewhere safe, away from your phone: they let you in if you lose it.",
        resetPassword,
      ],
    },
    two_factor_off: {
      subject: "Two-factor authentication is off",
      text: [
        `Two-factor authentication was turned off for ${account}. Your recovery codes don't work any more.`,
        resetPassword,
      ],
    },
    codes_renewed: {
      subject: "You have new recovery codes",
      text: [
        `New recovery codes were made for ${account}. The old ones don't work any more.`,
        resetPassword,
      ],
    },
    recovery_code_used: {
      subject: "A recovery code was used to sign in",
      text: [
        `Someone signed in to ${account} with the password and a recovery code. ${left}`,
        resetPassword,
      ],
    },
    phone_replacing: {
      subject: "Someone is replacing the phone on your account",
      text: [
        `Someone gave the password and a recovery code for ${account}, to set up a new phone for two-factor authentication.`,
        freeze,
      ],
      button: "This wasn't me",
    },
    phone_replaced: {
      subject: "Your account has a new phone",
      text: [
        `A new phone now makes the two-factor codes for ${account}. The old phone and the old recovery codes don't work any more, and everyone else was signed out.`,
        freeze,
      ],
      button: "This wasn't me",
    },
    two_factor_reset: {
      subject: "Two-factor authentication was reset",
      text: [
        `${appName === null ? "We" : `The team behind ${appName}`} turned off two-factor authentication for ${account} and signed everyone out.`,
        notice.needsNewPassword
          ? 'Your old password doesn\'t work any more. Choose a new one with "Forgot password?", and then turn two-factor authentication on again.'
          : "Sign in with your password, and then turn two-factor authentication on again.",
        `If you didn't ask for this, ${support}.`,
      ],
    },
    reset_requested: {
      subject: "Someone asked us to turn off your two-factor authentication",
      text: [
        `We were asked to turn off two-factor authentication for ${account}, because the phone and the recovery codes are lost. That happens in 72 hours at the earliest.`,
        "If you didn't ask for this, or you found them, use this link to stop it. Signing in with your phone or a recovery code stops it as well.",
      ],
      button: "Stop this request",
    },
  };

  const { subject, text, button } = texts[kind];
  const when = `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const paragraphs = [
    ...text.map((t) => `<p>${escapeHtml(t)}</p>`),
    ...(button && link
      ? [`<p><a href="${escapeHtml(link)}">${escapeHtml(button)}</a></p>`]
      : []),
    `<p style="color:#6b7280;font-size:13px">${when}${ipAddress ? `, from ${escapeHtml(ipAddress)}` : ""}</p>`,
    sentFor(appName),
  ];
  await deliver(
    to,
    subject,
    `<h2>${escapeHtml(subject)}</h2>${paragraphs.join("")}`,
    `${kind} notice for ${to}${link ? `: ${link}` : ""}`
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
      ${sentFor(appName)}
    `;
  await deliver(to, subject, body, `google linked notice for ${to}`);
}

/** Tells a customer that we stopped sending to one of their webhooks. */
export async function sendWebhookOffEmail(
  to: string,
  appName: string,
  url: string
): Promise<void> {
  const subject = "We turned off a webhook that isn't working";
  const body = `
      <h2>${subject}</h2>
      <p>For more than a day, none of ${escapeHtml(appName)}'s events got through to ${escapeHtml(url)}, so we stopped sending them.</p>
      <p>The dashboard shows what your server answered. Once it works, turn the webhook on again there. Events from while it is off aren't sent.</p>
      <p><a href="${env.DASHBOARD_URL}/app/webhooks">Your webhooks</a></p>
    `;
  await deliver(to, subject, body, `webhook off notice for ${to}`);
}

/** Tells a tenant when the beta ends for them and what changes. */
export async function sendBetaEndEmail(
  to: string,
  appName: string,
  limitsStartAt: Date
): Promise<void> {
  const date = limitsStartAt.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const n = (v: number) => v.toLocaleString("en-US");
  const body = `
      <h2>Paid plans start on ${date}</h2>
      <p>SentinelAuth's free beta is ending. From ${date}, ${escapeHtml(appName)} is on the Free plan: ${n(PLANS.free.activeUsers)} active users and ${n(PLANS.free.emails)} emails a month.</p>
      <p>You don't have to do anything, and nothing is charged unless you choose Pro. If you go over a limit, new sign-ups pause until the next month or an upgrade; your existing users can still sign in, and their codes keep going out up to ${n(PLANS.free.emails * EMAIL_CEILING_FACTOR)} emails. A custom auth domain you already use keeps working.</p>
      <p><a href="${env.DASHBOARD_URL}/pricing">Plans and prices</a> · <a href="${env.DASHBOARD_URL}/app/usage">Your usage</a></p>
    `;
  await deliver(
    to,
    `SentinelAuth paid plans start on ${date}`,
    body,
    `beta end notice for ${to}`
  );
}

/** Warns a tenant at 80% and 100% of a monthly limit. */
export async function sendLimitWarningEmail(
  to: string,
  input: {
    appName: string;
    what: "emails" | "active users" | "extra emails";
    used: number;
    limit: number;
    reached: boolean;
    plan: PlanId;
    /** The tenant pays for emails over its limit. */
    extraEmailsOn: boolean;
  }
): Promise<void> {
  const n = (v: number) => v.toLocaleString("en-US");
  const { what, reached } = input;
  const usagePage = `${env.DASHBOARD_URL}/app/usage`;
  const contact = `<a href="${env.DASHBOARD_URL}/contact">Contact us</a>`;
  const price = `$${EXTRA_EMAILS.USD_PER_THOUSAND.toFixed(2)} per 1,000`;

  let subject = reached
    ? `New sign-ups are paused: ${what} limit reached`
    : `You've used 80% of this month's ${what}`;
  let heading = reached ? "Limit reached" : "Close to your limit";
  let effect = `${
    reached
      ? "New sign-ups are paused until next month."
      : "At the limit, new sign-ups pause until next month."
  } Existing users can still sign in.`;
  let next =
    input.plan === "free"
      ? `<a href="${usagePage}">Upgrade to Pro</a> to raise the limit.`
      : `${contact} to raise the limit.`;

  if (what === "emails") {
    if (input.extraEmailsOn) {
      subject = reached
        ? "You've used your plan's emails; extra emails are now charged"
        : subject;
      heading = reached ? "Extra emails have started" : heading;
      effect = `${reached ? "Emails keep going out and" : "After the limit, emails keep going out and"} cost ${price}, up to the monthly maximum you set.`;
      next = `<a href="${usagePage}">See or change your maximum</a>.`;
    } else {
      effect += ` Their sign-in codes and password resets stop at ${n(input.limit * EMAIL_CEILING_FACTOR)} emails.`;
      if (input.plan === "pro") {
        next = `<a href="${usagePage}">Turn on extra emails</a> (${price}), or <a href="${env.DASHBOARD_URL}/contact">contact us</a> about higher limits.`;
      }
    }
  } else if (what === "extra emails") {
    subject = reached
      ? "New sign-ups are paused: extra emails maximum reached"
      : "You've used 80% of your extra emails";
    heading = reached
      ? "Extra emails maximum reached"
      : "Close to your extra emails maximum";
    effect = reached
      ? "You won't be charged more this month. New sign-ups are paused until next month. Existing users can still sign in, though their emailed codes may stop."
      : "At the maximum you set, charges stop and new sign-ups pause until next month.";
    next = `<a href="${usagePage}">Raise your maximum</a> to keep sign-ups open.`;
  }

  await deliver(
    to,
    subject,
    `
      <h2>${heading}</h2>
      <p>${escapeHtml(input.appName)} has used ${n(input.used)} of its ${n(input.limit)} ${what} this month.</p>
      <p>${effect}</p>
      <p>${next}</p>
    `,
    `limit warning for ${to}: ${input.used}/${input.limit} ${what}`
  );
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
