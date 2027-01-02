import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, type LegalSection } from "@/components/marketing/LegalPage";
import { LEGAL } from "@/lib/legal";
import { PRICING, usd } from "@/lib/pricing";
import { SITE } from "@/lib/site";
import { DOCS_URL } from "@/lib/env";

export const metadata: Metadata = {
  title: "Terms of Service · SentinelAuth",
  description: "The terms for using the hosted SentinelAuth service.",
  alternates: { canonical: "/terms" },
};

const mail = (
  <a href={`mailto:${LEGAL.CONTACT_EMAIL}`}>{LEGAL.CONTACT_EMAIL}</a>
);

const summary = (
  <ul>
    <li>
      SentinelAuth is in <strong>beta and free</strong>. There is no uptime
      guarantee yet, and features may change.
    </li>
    <li>
      Your users&apos; data belongs to you. You must tell your users that you
      use SentinelAuth and keep your secret key secret.
    </li>
    <li>Don&apos;t use it for phishing, spam, attacks or anything illegal.</li>
    <li>
      Before paid plans start, you get 30 days&apos; notice, and nothing is
      charged unless you choose a paid plan.
    </li>
  </ul>
);

const sections: LegalSection[] = [
  {
    id: "agreement",
    title: "Agreement",
    body: (
      <>
        <p>
          These terms are an agreement between you and {LEGAL.OPERATOR_NAME}{" "}
          (&quot;we&quot;, &quot;us&quot;), who runs the hosted SentinelAuth
          service at <code>sentinelauth.org</code> (the &quot;Service&quot;). By
          creating an account or using the Service you accept them. If you use
          it for an organisation, you confirm you may accept them on its behalf,
          and &quot;you&quot; includes that organisation.
        </p>
        <p>
          The SentinelAuth source code is open source under the MIT licence.
          That licence, not these terms, covers your use of the code itself,
          including running it on your own servers.
        </p>
      </>
    ),
  },
  {
    id: "the-service",
    title: "The Service and the beta",
    body: (
      <>
        <p>
          The Service lets you add sign-in, account management and risk-based
          verification to your apps through our API, SDKs and dashboard.
        </p>
        <p>
          The Service is in public beta. We may add, change or remove features
          and set reasonable usage limits. We will give notice before removing
          anything you rely on, unless security requires a faster change.
        </p>
      </>
    ),
  },
  {
    id: "your-account",
    title: "Your account",
    body: (
      <ul>
        <li>You must be at least 18 and give accurate details.</li>
        <li>
          You are responsible for everything done with your account and API
          keys. Keep your password and secret key safe, turn on what protects
          them, and tell us at once if you think one has leaked.
        </li>
        <li>
          Secret keys belong on your server only, never in browser or mobile app
          code.
        </li>
      </ul>
    ),
  },
  {
    id: "your-users",
    title: "Your users and their data",
    body: (
      <>
        <p>
          For your end users&apos; personal data, you are the controller and we
          process it for you, as described in our{" "}
          <Link href="/privacy">Privacy Policy</Link>. You agree to:
        </p>
        <ul>
          <li>
            Tell your users, in your own privacy notice, that you use
            SentinelAuth for sign-in and risk checks, and have a lawful basis
            for doing so.
          </li>
          <li>
            Handle your users&apos; requests to see or delete their data. You
            can delete users from the dashboard, and we will help where you need
            us.
          </li>
          <li>Follow the laws that apply to your app and your users.</li>
        </ul>
        <p>
          If you use the{" "}
          <Link href={`${DOCS_URL}/guides/risk-check/`}>risk check API</Link>{" "}
          with your own login, you also agree to:
        </p>
        <ul>
          <li>
            Say so in your privacy notice, and send us no names or email
            addresses as user IDs.
          </li>
          <li>
            Delete a user&apos;s data here too, through the API or the
            dashboard, when they delete their account with you.
          </li>
          <li>
            While it is in beta, not refuse or lock out anyone because of the
            score alone. Ask for another proof instead, such as an emailed code.
          </li>
        </ul>
        <p>
          Your data stays yours. We use it only to provide and secure the
          Service.
        </p>
      </>
    ),
  },
  {
    id: "acceptable-use",
    title: "Acceptable use",
    body: (
      <>
        <p>You must not use the Service to:</p>
        <ul>
          <li>
            Phish, impersonate others, or collect credentials for any service
            you don&apos;t operate.
          </li>
          <li>
            Send spam or unsolicited messages, including through our
            verification emails.
          </li>
          <li>
            Break the law or infringe other people&apos;s rights, or support an
            app that does.
          </li>
          <li>
            Attack, probe or overload the Service, or get around its limits or
            security. Load or security testing needs our written permission
            first; report vulnerabilities as described in our security policy on
            GitHub.
          </li>
          <li>Resell the Service as your own without our agreement.</li>
        </ul>
      </>
    ),
  },
  {
    id: "fees",
    title: "Fees",
    body: (
      <>
        <p>
          The Service is free during the beta. The price and limits of each plan
          are on our <Link href="/pricing">pricing page</Link>. We will email
          you at least 30 days before the limits of paid plans start for your
          account, and nothing is charged unless you choose a paid plan.
        </p>
        <p>
          If an app passes a monthly limit of its plan, new sign-ups to it pause
          until the next month or an upgrade. Its existing users can keep
          signing in, but emailed codes and password resets stop at twice the
          email limit.
        </p>
        <p>
          On Pro you can turn on extra emails: you agree to pay{" "}
          {usd(PRICING.EXTRA_EMAILS_USD_PER_THOUSAND)}, plus any sales tax, for
          each full 1,000 emails sent over the monthly limit while they are on,
          up to a monthly maximum you set. They are off unless you turn them on,
          and you can change the maximum or turn them off at any time in the
          dashboard; emails already sent are still charged. We count usage by
          calendar month (UTC) and add the charge to your next Pro bill, or
          charge it at once if you have cancelled Pro. At your maximum, the
          limits above apply. All emails your app causes us to send count,
          including those from automated or abusive sign-ups. We don&apos;t
          charge for extra users.
        </p>
        <p>
          Pro is billed monthly in advance and renews until you cancel, which
          you can do at any time in the dashboard. Payments are handled by
          Paddle, which sells Pro to you as our reseller, takes the payment and
          adds any sales tax. Paddle&apos;s buyer terms, shown at checkout, also
          apply. Refunds are covered by our{" "}
          <Link href="/refunds">Refund Policy</Link>. If we raise a price you
          pay or lower the limits of a plan you pay for, we email you at least
          30 days before.
        </p>
        <p>
          If a payment fails, Paddle tries again and asks you to update your
          card. Pro stays on meanwhile, but extra emails stop. If the payment
          still doesn&apos;t go through, your app moves to the Free plan.
        </p>
        <p>
          Limits, price and payment on a Custom plan are agreed with you in
          writing. Where that agreement differs from this section, the agreement
          applies.
        </p>
      </>
    ),
  },
  {
    id: "availability",
    title: "Availability and support",
    body: (
      <p>
        We work to keep the Service running and secure, but during the beta we
        don&apos;t promise any level of uptime. Planned maintenance and
        incidents are announced where we can
        {SITE.STATUS_URL ? (
          <>
            {" "}
            on our <a href={SITE.STATUS_URL}>status page</a>
          </>
        ) : null}
        . Support is by email at {mail}, on a best-effort basis.
      </p>
    ),
  },
  {
    id: "ending",
    title: "Suspension and closing an account",
    body: (
      <>
        <p>
          You can stop using the Service at any time and ask us to delete your
          account.
        </p>
        <p>
          We may suspend or close an account that breaks these terms, puts the
          Service or other people at risk, or that the law requires us to stop
          serving. We will warn you first and give you time to fix the problem,
          unless the risk is serious or immediate.
        </p>
        <p>
          After an account closes, we delete its data, including its end users,
          within 30 days. Copies in backups expire 30 days after that. Before
          closing your account, you can ask us for an export of your users.
        </p>
      </>
    ),
  },
  {
    id: "ip",
    title: "Names, code and feedback",
    body: (
      <p>
        The SentinelAuth name and logo are ours; please don&apos;t use them in a
        way that suggests we endorse you. If you send us ideas or feedback, we
        may use them without owing you anything.
      </p>
    ),
  },
  {
    id: "disclaimer",
    title: "Disclaimer",
    body: (
      <p>
        The Service is provided &quot;as is&quot; and &quot;as available&quot;.
        Risk scoring reduces the chance of account takeover but can&apos;t catch
        every attack or avoid every false alarm. To the extent the law allows,
        we make no other promises, including that the Service is fit for a
        particular purpose or free of errors.
      </p>
    ),
  },
  {
    id: "liability",
    title: "Limitation of liability",
    body: (
      <p>
        To the extent the law allows, we are not liable for indirect or
        consequential losses, such as lost profits, revenue or data, and our
        total liability for any claim about the Service is limited to the
        greater of what you paid us in the 12 months before the claim and USD
        100. Nothing in these terms limits liability that the law does not allow
        to be limited.
      </p>
    ),
  },
  {
    id: "changes",
    title: "Changes to these terms",
    body: (
      <p>
        We may update these terms. For an important change, we will email you at
        least 30 days before it takes effect. If you continue using the Service
        after that, the new terms apply; if you don&apos;t accept them, you can
        close your account.
      </p>
    ),
  },
  {
    id: "law",
    title: "Governing law",
    body: (
      <p>
        These terms are governed by the laws of {LEGAL.JURISDICTION}, and its
        courts handle any dispute, unless the law of the country you live in
        gives you the right to bring a claim there.
      </p>
    ),
  },
  {
    id: "contact",
    title: "Contact",
    body: <p>Questions about these terms: {mail}.</p>,
  },
];

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" summary={summary} sections={sections} />
  );
}
