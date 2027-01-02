import type { Metadata } from "next";
import Link from "next/link";
import {
  GuideSections,
  type GuideSection,
} from "@/components/marketing/GuideSections";
import { Snippet, trimCode } from "@/components/marketing/Snippet";
import { DASHBOARD_URL } from "@/lib/env";
import { sourceTokens } from "@/lib/source-tokens";
import { WEBHOOK_EVENTS, WEBHOOK_EXAMPLE, WEBHOOK_FILES } from "@/lib/webhooks";

export const metadata: Metadata = {
  title: "Webhooks · SentinelAuth",
  description:
    "Your server hears when a user signs up, signs in, changes the password or is deleted. Signed, and sent again until it gets through.",
  alternates: { canonical: "/webhooks" },
};

/** What `data` holds besides the user's ID. */
const DATA: Record<string, string> = {
  "user.created": "email, method (password or google)",
  "sign_in.succeeded": "riskScore, codeAsked, ipAddress, userAgent",
  "sign_in.challenged": "riskScore, reason, ipAddress, userAgent",
};

function NodeFile({ path }: { path: keyof typeof WEBHOOK_FILES }) {
  const code = WEBHOOK_FILES[path];
  return (
    <Snippet
      file={path}
      code={code}
      tokens={sourceTokens(path, trimCode(code))}
    />
  );
}

const sections: GuideSection[] = [
  {
    id: "start",
    title: "Add one",
    body: (
      <>
        <ol>
          <li>
            Open <Link href={`${DASHBOARD_URL}/app/webhooks`}>Webhooks</Link> in
            the dashboard, enter an <code>https://</code> address on your server
            and choose the events.
          </li>
          <li>
            Save the signing secret (<code>whsec_…</code>) on your server as{" "}
            <code>SENTINEL_WEBHOOK_SECRET</code>. It is shown once.
          </li>
          <li>
            Press <strong>Send a test</strong>. Your server gets a{" "}
            <code>webhook.test</code> event, and the dashboard shows what it
            answered.
          </li>
        </ol>
        <p>
          The address must be public. To try it on your own computer, use a
          tunnel such as <code>cloudflared</code> or <code>ngrok</code>.
        </p>
      </>
    ),
  },
  {
    id: "events",
    title: "The events",
    body: (
      <>
        <table>
          <thead>
            <tr>
              <th>Type</th>
              <th>When</th>
              <th>
                In <code>data</code>, besides <code>userId</code>
              </th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(WEBHOOK_EVENTS).map(([type, when]) => (
              <tr key={type}>
                <td>
                  <code>{type}</code>
                </td>
                <td>{when}</td>
                <td>{DATA[type] ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>We send a POST request like this:</p>
        <Snippet file="Body" language="text" code={WEBHOOK_EXAMPLE} />
        <p>
          <code>riskScore</code> is between 0 and 1, and <code>null</code> when
          our risk engine couldn&apos;t be reached. <code>reason</code> is{" "}
          <code>risk</code>, <code>two_factor</code> (the user has it on),{" "}
          <code>too_many_sign_ins</code> or{" "}
          <code>new_device_after_wrong_passwords</code>. We may add fields and
          events, so ignore what you don&apos;t know.
        </p>
      </>
    ),
  },
  {
    id: "verify",
    title: "Check the signature",
    body: (
      <>
        <p>
          Anyone can send a request to your address. The signature proves that
          it comes from us, so check it before you use the event.
        </p>
        <NodeFile path="verify-webhook.js" />
        <p>In an Express app:</p>
        <NodeFile path="server.js" />
        <p>
          <code>saveEventId</code> and <code>createProfile</code> are yours. We
          follow{" "}
          <a href="https://www.standardwebhooks.com">Standard Webhooks</a>, so
          its libraries for Python, Go, Ruby, PHP, Java, C# and others check our
          signature too.
        </p>
      </>
    ),
  },
  {
    id: "retries",
    title: "When your server doesn't answer",
    body: (
      <>
        <p>
          Answer with any 2xx status within 10 seconds. Do slow work afterwards.
          Anything else counts as failed, redirects included, and we try again
          after 10 seconds, 1 minute, 10 minutes, 1 hour, 3 hours, 8 hours and
          16 hours.
        </p>
        <ul>
          <li>
            <strong>Events can come twice.</strong> If your answer gets lost, we
            send the event again. Its <code>webhook-id</code> header stays the
            same.
          </li>
          <li>
            <strong>They can come in another order.</strong> Use{" "}
            <code>timestamp</code> when that matters.
          </li>
          <li>
            <strong>A webhook can turn itself off.</strong> When an event failed
            for the last time and nothing got through since it happened, we stop
            and email you. Events from while it is off aren&apos;t sent.
          </li>
        </ul>
        <p>
          The dashboard keeps what we sent for 30 days, with your server&apos;s
          answer and a button to send it again. When a user is deleted, their
          events are deleted too, and you get <code>user.deleted</code>.
        </p>
      </>
    ),
  },
  {
    id: "secret",
    title: "If the secret leaks",
    body: (
      <p>
        Add a second webhook with the same address and accept both secrets for a
        moment. Then delete the first one. An app can have five.
      </p>
    ),
  },
];

export default function WebhooksGuide() {
  return (
    <article className="mx-auto max-w-3xl px-6 py-16">
      <p className="text-caption uppercase tracking-wide">Guide</p>
      <h1 className="text-display-xl mt-2">Webhooks</h1>
      <div className="legal-prose mt-4">
        <p>
          Your server hears about it when a user signs up, signs in, changes the
          password or is deleted. So you can create a profile, send a welcome
          email or clean up, without asking our API all the time.
        </p>
      </div>
      <GuideSections sections={sections} />
    </article>
  );
}
