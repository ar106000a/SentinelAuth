import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Snippet, trimCode } from "@/components/marketing/Snippet";
import { DASHBOARD_URL } from "@/lib/env";
import { PRICING } from "@/lib/pricing";
import { RISK_ANSWER, RISK_CURL, RISK_NODE } from "@/lib/risk-check-files";
import { sourceTokens } from "@/lib/source-tokens";

export const metadata: Metadata = {
  title: "Risk check API · SentinelAuth",
  description:
    "Keep your own login and ask SentinelAuth how risky a sign-in looks. One call from your server, no script in your pages.",
  alternates: { canonical: "/risk-check" },
};

function NodeFile({
  path,
  name,
}: {
  path: keyof typeof RISK_NODE;
  name?: string;
}) {
  const code = RISK_NODE[path];
  return (
    <Snippet
      file={name ?? path}
      code={code}
      tokens={sourceTokens(path, trimCode(code))}
    />
  );
}

function Rows({
  head,
  rows,
}: {
  head: string[];
  rows: [ReactNode, ...ReactNode[]][];
}) {
  return (
    <table>
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((cells, i) => (
          <tr key={i}>
            {cells.map((cell, j) => (
              <td key={j}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const sections: { id: string; title: string; body: ReactNode }[] = [
  {
    id: "first-check",
    title: "Your first check",
    body: (
      <>
        <p>
          <Link href={`${DASHBOARD_URL}/register`}>Sign up</Link>, copy your
          secret key (<code>sk_…</code>) from <strong>API keys</strong> and keep
          it on your server. Then:
        </p>
        <Snippet file="Terminal" code={RISK_CURL} />
        <p>The answer:</p>
        <Snippet file="Response" language="text" code={RISK_ANSWER} />
        <p>
          There is no score yet, because there is nothing to compare this
          user&apos;s first sign-in with. Send it once more and you get one.
        </p>
      </>
    ),
  },
  {
    id: "node",
    title: "In a Node app",
    body: (
      <>
        <p>
          Ask <strong>after the password was right</strong> and before you start
          the session. Report wrong passwords too: several of them just before a
          sign-in are one of the strongest signs of guessing.
        </p>
        <NodeFile path="risk.js" />
        <NodeFile path="login.js" />
        <p>
          The example uses Express with <code>cookie-parser</code>. Behind a
          proxy, set Express&apos;s <code>trust proxy</code> so that{" "}
          <code>req.ip</code> is the visitor and not the proxy.
        </p>
        <p>
          This version only watches. Leave it for about four weeks, then look at{" "}
          <strong>Risk check</strong> in the dashboard: it shows what a limit
          would have done to your real sign-ins.
        </p>
      </>
    ),
  },
  {
    id: "react",
    title: "What to do with a risky sign-in",
    body: (
      <>
        <p>
          The score protects nobody until your app reacts to it. You don&apos;t
          need two-factor authentication for that. From least work to most:
        </p>
        <ul>
          <li>
            <strong>Look at it</strong> in our dashboard.
          </li>
          <li>
            <strong>Email the user</strong>: &quot;New sign-in. Was this
            you?&quot; Yes: report <code>challenge_passed</code>. No: end the
            sessions, have them choose a new password and report{" "}
            <code>account_takeover</code>.
          </li>
          <li>
            <strong>Ask for the password again</strong> before that session
            changes the email address, the password or a payout.
          </li>
          <li>
            <strong>Email a code</strong> before you let them in, only for risky
            sign-ins. One extra page, and nothing to set up for your users.
          </li>
        </ul>
        <p>The last one in code:</p>
        <NodeFile path="login-with-code.js" name="login.js" />
        <p>When the code comes back:</p>
        <NodeFile path="verify-code.js" />
        <p>
          Ask for a code on <code>new_device</code> together with{" "}
          <code>failed_attempts</code> whatever the score is, as above. Never
          lock an account on the score alone: anyone can type wrong passwords
          for someone else&apos;s account.
        </p>
      </>
    ),
  },
  {
    id: "fields",
    title: "What you send",
    body: (
      <>
        <p>
          <code>POST /api/risk/checks</code>
        </p>
        <Rows
          head={["Field", "What it is"]}
          rows={[
            [
              <code key="f">userId</code>,
              "Your own ID for the user, as text or a whole number. No email address: send another ID or a hash.",
            ],
            [
              <code key="f">deviceId</code>,
              "A random ID of 16 to 128 characters that your server keeps in an HttpOnly cookie, or your app on the phone. Check what comes back from the browser and replace anything you didn't make.",
            ],
            [
              <code key="f">ip</code>,
              "The visitor's address, IPv4 or IPv6. Not your server's or proxy's.",
            ],
            [
              <code key="f">userAgent</code>,
              "Optional: the browser. Kept with the check; it doesn't change the score.",
            ],
            [
              <code key="f">completed</code>,
              <>
                Optional. <code>true</code> when this sign-in goes through
                whatever we answer. Otherwise report the outcome afterwards.
              </>,
            ],
          ]}
        />
        <p>
          Retrying a call? Send the same <code>Idempotency-Key</code> header
          with it: you get the first answer again and it counts once.
        </p>
      </>
    ),
  },
  {
    id: "answer",
    title: "What you get",
    body: (
      <>
        <Rows
          head={["Field", "What it is"]}
          rows={[
            [
              <code key="f">score</code>,
              <>
                From 0 to 1, higher is riskier, or <code>null</code>. It orders
                sign-ins by risk; it is not a probability.
              </>,
            ],
            [
              <code key="f">status</code>,
              <>
                <code>scored</code>, or why there is no score:{" "}
                <code>no_history</code>, <code>engine_unavailable</code> or{" "}
                <code>limit_reached</code>.
              </>,
            ],
            [
              <code key="f">signals</code>,
              <>
                What was unusual: <code>new_device</code>,{" "}
                <code>impossible_travel</code>, <code>unusual_hour</code>,{" "}
                <code>failed_attempts</code>, <code>many_addresses</code>,{" "}
                <code>long_inactive</code>. For you, not for the person signing
                in: it would tell an attacker what to change.
              </>,
            ],
            [
              <code key="f">history</code>,
              <>
                How well we know the user: <code>none</code>, <code>short</code>{" "}
                or, from ten sign-ins on, <code>enough</code>.
              </>,
            ],
            [
              <code key="f">missing</code>,
              <>
                <code>location</code> when we have none for the address, so
                travel can&apos;t be seen.
              </>,
            ],
            [
              <code key="f">modelVersion</code>,
              "Which model gave the score. Don't compare scores of two versions.",
            ],
            [
              <code key="f">id</code>,
              <>
                For reporting the outcome. <code>null</code> with{" "}
                <code>limit_reached</code>.
              </>,
            ],
          ]}
        />
        <p>
          All of these come with status 200. We answer within about a second
          even when our risk engine is down. For everything else, such as a
          network error, let the sign-in go on, as the example does.
        </p>
      </>
    ),
  },
  {
    id: "outcomes",
    title: "Tell us how it ended",
    body: (
      <>
        <p>
          <code>POST /api/risk/checks/&#123;id&#125;/outcome</code> with one
          word. We learn a user&apos;s devices, hours and places only from
          sign-ins that went through, so without outcomes there is never a
          score.
        </p>
        <Rows
          head={["Outcome", "When", "Do we learn from it?"]}
          rows={[
            [
              <code key="o">completed</code>,
              "They got in and you didn't ask for anything.",
              "Yes, unless the score was 0.7 or more.",
            ],
            [
              <code key="o">challenge_passed</code>,
              "They passed your code, or said that it was them.",
              "Yes.",
            ],
            [
              <code key="o">challenge_failed</code>,
              "They didn't pass it.",
              "No.",
            ],
            [
              <code key="o">account_takeover</code>,
              "It wasn't the user. Also in the dashboard.",
              "No, and we forget that device.",
            ],
          ]}
        />
        <p>
          The first three are accepted for 7 days, a takeover for as long as we
          keep the check. <code>completed</code> and{" "}
          <code>challenge_failed</code> can still become{" "}
          <code>challenge_passed</code>.
        </p>
      </>
    ),
  },
  {
    id: "mistakes",
    title: "Before you rely on it",
    body: (
      <>
        <ul>
          <li>
            <strong>Call it after the password check</strong>, never before.
            Otherwise strangers who only know a username teach us that
            user&apos;s habits.
          </li>
          <li>
            <strong>Send the visitor&apos;s IP address</strong> as your own
            proxy reports it. Don&apos;t take any <code>X-Forwarded-For</code>{" "}
            that a browser sends: the visitor could choose their own place.
          </li>
          <li>
            <strong>Keep the device cookie at sign-out.</strong> If you clear
            it, every sign-in is a new device.
          </li>
          <li>
            <strong>Wait for the call on serverless hosts</strong>, or use their
            way of running code after the response. The function stops once it
            has answered, and an unfinished call is lost.
          </li>
          <li>
            <strong>Use a second app for staging.</strong> With one key, user 42
            of both shares one history.
          </li>
          <li>
            <strong>Leave out</strong> token refreshes, and support staff who
            sign in as a user.
          </li>
          <li>
            <strong>Call it once at sign-up</strong>, with{" "}
            <code>completed: true</code>. The first real sign-in then has
            something to be compared with.
          </li>
          <li>
            <strong>Is your website on another domain than your API?</strong>{" "}
            Browsers may drop the cookie. Keep the random ID in the
            website&apos;s local storage and send it with the login.
          </li>
        </ul>
        <p>
          Some real users will look risky: people who turn a VPN on and off,
          teams that share one account, and people who open sign-in links inside
          their mail app. That&apos;s why asking for a code is better than
          refusing.
        </p>
      </>
    ),
  },
  {
    id: "limits",
    title: "Limits, price and your users' data",
    body: (
      <>
        <p>
          The risk check is in beta and free, up to{" "}
          {PRICING.RISK_CHECKS_PER_MONTH.toLocaleString("en-US")} checks a month
          for each app and 20 a second. After that you get{" "}
          <code>limit_reached</code> and no score until the next month.
          We&apos;ll email you at least 30 days before the price changes.
        </p>
        <p>
          We store what you send for each check, with an approximate location
          and the score, for 12 months. The device ID is stored only as a hash.
          We don&apos;t train our model on it. Name us in your privacy notice
          (see our <Link href="/privacy">Privacy Policy</Link> and{" "}
          <Link href="/terms">Terms</Link>). When one of your users deletes
          their account, call <code>deleteRiskData</code> from the example, or
          delete them in the dashboard.
        </p>
        <p>The two calls that the tables above leave out:</p>
        <Rows
          head={["Call", "Body"]}
          rows={[
            [
              <code key="c">POST /api/risk/failures</code>,
              <>
                <code>userId</code>. A wrong password, counted for an hour.
              </>,
            ],
            [
              <code key="c">POST /api/risk/users/delete</code>,
              <>
                <code>userId</code>. Deletes everything we have about them.
              </>,
            ],
          ]}
        />
        <p>
          Don&apos;t have a login yet, or don&apos;t want to build the code
          step? <Link href="/quickstart">Our full sign-in</Link> has all of this
          built in.
        </p>
      </>
    ),
  },
];

export default function RiskCheckGuidePage() {
  return (
    <article className="mx-auto max-w-3xl px-6 py-16">
      <p className="text-caption uppercase tracking-wide">Risk check · beta</p>
      <h1 className="text-display-xl mt-2">
        Keep your login. Ask us how risky it looks.
      </h1>
      <div className="legal-prose mt-4">
        <p>
          Your server sends one request after each correct password. We compare
          the sign-in with that user&apos;s earlier ones and answer with a score
          and what was unusual. We only report: your app decides what happens.
          Your login stays as it is, whatever it is built with, and there is no
          script to add to your pages.
        </p>
      </div>

      <nav
        aria-label="Contents"
        className="mt-10 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-6"
      >
        <h2 className="text-caption font-medium uppercase tracking-wide">
          Contents
        </h2>
        <ol className="text-body mt-3 grid gap-1.5">
          {sections.map((s) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                className="text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              >
                {s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      {sections.map((s) => (
        <section
          key={s.id}
          id={s.id}
          aria-labelledby={`${s.id}-title`}
          className="mt-12 scroll-mt-24 border-t border-[var(--color-border)] pt-8"
        >
          <h2 id={`${s.id}-title`} className="text-display-md">
            {s.title}
          </h2>
          <div className="legal-prose mt-4">{s.body}</div>
        </section>
      ))}
    </article>
  );
}
