import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, type LegalSection } from "@/components/marketing/LegalPage";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy Policy · SentinelAuth",
  description:
    "What SentinelAuth collects, why, where it is stored, how long it is kept and your rights.",
  alternates: { canonical: "/privacy" },
};

const mail = (
  <a href={`mailto:${LEGAL.CONTACT_EMAIL}`}>{LEGAL.CONTACT_EMAIL}</a>
);

const summary = (
  <ul>
    <li>
      SentinelAuth signs people in to apps built by our customers. For those
      apps&apos; users, <strong>the app is in charge of the data</strong>; we
      process it on the app&apos;s behalf.
    </li>
    <li>
      To spot account takeovers we record each sign-in&apos;s IP address,
      approximate location, browser and a device identifier, and score the risk
      automatically. A high score asks for an extra check; it never locks anyone
      out on its own.
    </li>
    <li>
      No advertising, no analytics trackers, no selling or sharing of data for
      marketing. Data is stored in {LEGAL.HOSTING_REGION}.
    </li>
    <li>
      Sign-in records are deleted after {LEGAL.SECURITY_LOG_RETENTION}. Backups
      after 30 days.
    </li>
  </ul>
);

const sections: LegalSection[] = [
  {
    id: "who-we-are",
    title: "Who we are and what this covers",
    body: (
      <>
        <p>
          SentinelAuth is an authentication service run by {LEGAL.OPERATOR_NAME}{" "}
          (&quot;we&quot;, &quot;us&quot;). This policy covers the hosted
          service at <code>sentinelauth.org</code> and its subdomains: the API,
          the dashboard and the demo app.
        </p>
        <p>We handle personal data in two roles:</p>
        <ul>
          <li>
            <strong>Our customers (&quot;tenants&quot;).</strong> When you
            create a dashboard account, we decide how that data is used. We are
            its controller.
          </li>
          <li>
            <strong>Our customers&apos; users (&quot;end users&quot;).</strong>{" "}
            When you sign in to an app that uses SentinelAuth, that app&apos;s
            operator is the controller of your data, and we process it on their
            behalf and on their instructions. Their own privacy notice applies
            too, and they are your first contact for questions about your
            account.
          </li>
        </ul>
        <p>
          SentinelAuth is also open-source software. If someone runs it on their
          own servers, we never see that data and this policy does not apply to
          it.
        </p>
      </>
    ),
  },
  {
    id: "what-we-collect",
    title: "What we collect",
    body: (
      <>
        <h3>Tenant accounts</h3>
        <ul>
          <li>The app name and admin email address you register with.</li>
          <li>
            Your password, stored only as an Argon2id hash. We can&apos;t read
            it.
          </li>
          <li>
            Your settings: risk threshold, allowed website origins, token
            transport and, if you add them, your custom domain and its
            verification status, and your Google and Cloudflare keys (the secret
            ones stored encrypted).
          </li>
          <li>
            Dashboard sign-in sessions, and the security records described below
            for your own sign-ins.
          </li>
        </ul>

        <h3>End users, on behalf of tenants</h3>
        <ul>
          <li>Email address and whether it has been verified.</li>
          <li>
            Password, stored only as an Argon2id hash. If two-factor
            authentication is turned on, its secret is stored encrypted and its
            recovery codes only as keyed hashes.
          </li>
          <li>
            <strong>Sign-in records:</strong> time, IP address, the
            browser&apos;s user-agent string, an approximate location
            (city-level coordinates looked up from the IP address in a database
            on our own server, not sent to any outside service; it includes
            GeoLite data created by MaxMind, available from{" "}
            <a href="https://www.maxmind.com">maxmind.com</a>), a device
            identifier, the risk score and the signals behind it, and the
            outcome (success, failure, extra check required, password reset and
            so on).
          </li>
          <li>
            <strong>Device identifier:</strong> the SentinelAuth SDK computes it
            in the browser from characteristics such as screen size, installed
            fonts and browser settings, using the open-source FingerprintJS
            library. Only the resulting identifier is sent to us. It lets us
            recognise a device you have used before; it is not used to follow
            you across other websites.
          </li>
          <li>
            Your typical sign-in hours, the last sign-in time, IP address and
            location, and the devices you have used, so a sign-in can be
            compared with your usual pattern.
          </li>
          <li>
            Sessions, and one-time codes for email verification, password reset
            and sign-in checks (stored as hashes).
          </li>
        </ul>

        <h3>Users of apps with their own login (risk check API)</h3>
        <p>
          Some apps keep their own login and only ask us how risky a sign-in
          looks. You may never see our name there. For each sign-in the app
          sends us, on its behalf, we store:
        </p>
        <ul>
          <li>
            the app&apos;s ID for you, which must not be an email address, and
            the time;
          </li>
          <li>
            your IP address, the approximate location looked up from it as
            described above and, if the app sends it, the browser&apos;s
            user-agent string;
          </li>
          <li>
            a random device identifier that the app made, stored only as a hash;
          </li>
          <li>
            the risk score, the signals behind it, and what the app tells us
            about how the sign-in ended.
          </li>
        </ul>
        <p>
          We compare a sign-in with your earlier ones in the same app, never
          with other apps. Wrong passwords that the app reports are only
          counted, for an hour. Apps must not send us your password, name or
          email address.
        </p>

        <h3>Website visitors</h3>
        <p>
          We don&apos;t use advertising or social-media trackers, or any outside
          analytics service. We count how often each page of our website is
          opened and by about how many people, without cookies: our server turns
          your IP address and browser into a count that can&apos;t be turned
          back into them. What we keep is totals per page and day. Fonts are
          served from our own server. Like any web server, ours records requests
          (IP address, page, time, browser) in technical logs used for security
          and troubleshooting.
        </p>
      </>
    ),
  },
  {
    id: "how-we-use-it",
    title: "How we use it",
    body: (
      <>
        <ul>
          <li>
            <strong>To provide the service:</strong> create accounts, sign
            people in, keep them signed in, verify email addresses and reset
            passwords.
          </li>
          <li>
            <strong>To protect accounts:</strong> score each sign-in for risk
            (see the next section), detect credential stuffing, rate-limit
            abuse, and show tenants an audit log of security events in their
            app.
          </li>
          <li>
            <strong>To send service emails:</strong> verification codes,
            password resets and sign-in checks. We don&apos;t send marketing
            email to end users.
          </li>
          <li>
            <strong>To run the service:</strong> keep it secure, fix problems
            and measure overall usage.
          </li>
        </ul>
        <p>
          We do not sell personal data, share it for advertising, or use it to
          build profiles for anyone else. The risk model was trained on
          synthetic data, and we do not use customer data to train it, including
          what apps tell us about how a sign-in ended. If that changes, we will
          update this policy and tell tenants beforehand.
        </p>
        <p>
          Where laws such as the GDPR require a legal basis: for tenant accounts
          we rely on our contract with you and on our legitimate interest in
          keeping the service secure; for end users, the tenant chooses the
          legal basis and we act on their instructions.
        </p>
      </>
    ),
  },
  {
    id: "risk-scoring",
    title: "Automated risk scoring",
    body: (
      <>
        <p>
          Every sign-in gets a risk score between 0 and 1 from a
          machine-learning model. It looks at signals such as an unfamiliar
          device, a new location, travel between sign-ins that would be
          physically impossible, an unusual time of day, and a burst of failed
          attempts.
        </p>
        <p>
          When the score is above the threshold the tenant has set, you are
          asked to confirm it is you, for example with a code sent by email or
          from your authenticator app. The score alone never closes, blocks or
          deletes an account. If you think a decision was wrong, contact the app
          you were signing in to; they can see the sign-in in their audit log
          and contact us.
        </p>
        <p>
          Apps that use only our risk check API get the score and the signals,
          and decide themselves what to do. We don&apos;t let anyone in or keep
          anyone out there.
        </p>
      </>
    ),
  },
  {
    id: "cookies",
    title: "Cookies and browser storage",
    body: (
      <>
        <p>
          We use only what is needed to keep you signed in and to remember the
          theme you chose. No tracking or advertising cookies, so there is no
          cookie banner.
        </p>
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Where</th>
              <th>Purpose</th>
              <th>Lifetime</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <code>dashboard_session</code>
              </td>
              <td>The dashboard</td>
              <td>Keeps a tenant signed in to the dashboard.</td>
              <td>24 hours</td>
            </tr>
            <tr>
              <td>
                <code>sentinel_refresh</code>
              </td>
              <td>A tenant&apos;s own sign-in domain</td>
              <td>Keeps an end user signed in to that app.</td>
              <td>Up to 30 days</td>
            </tr>
            <tr>
              <td>
                <code>sentinel_theme</code>
              </td>
              <td>The website and the dashboard</td>
              <td>
                Remembers light or dark. Set only if you use the theme switch.
              </td>
              <td>1 year</td>
            </tr>
          </tbody>
        </table>
        <p>
          The first two are HttpOnly (page scripts can&apos;t read them), sent
          only over HTTPS and only to the site that set them. Apps that
          don&apos;t use a custom domain keep the equivalent sign-in token in
          the browser&apos;s local storage for that app&apos;s site instead.
        </p>
      </>
    ),
  },
  {
    id: "who-processes-it",
    title: "Where it is stored and who else processes it",
    body: (
      <>
        <p>
          All data is stored on servers in {LEGAL.HOSTING_REGION}. If you are
          elsewhere, your data is transferred to India to provide the service.
          We use these providers, each bound by its own data-protection terms:
        </p>
        <table>
          <thead>
            <tr>
              <th>Provider</th>
              <th>What for</th>
              <th>Data involved</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Amazon Web Services</td>
              <td>Servers, database, backups, email delivery</td>
              <td>All data described above</td>
            </tr>
            <tr>
              <td>Cloudflare (Turnstile)</td>
              <td>
                Telling people from bots when someone signs up to SentinelAuth,
                or to an app that has turned this check on
              </td>
              <td>
                The visitor&apos;s IP address and technical details of the
                browser and connection, sent straight from the browser. No email
                address or password.{" "}
                <a href="https://www.cloudflare.com/turnstile-privacy-policy/">
                  Cloudflare&apos;s notice
                </a>{" "}
                explains how it uses them.
              </td>
            </tr>
            <tr>
              <td>Google (Gmail) and Namecheap</td>
              <td>Our support inbox, and passing mail on to it</td>
              <td>Your address and what you write to us</td>
            </tr>
            <tr>
              <td>Paddle</td>
              <td>Payments, only for tenants that buy Pro</td>
              <td>
                The buyer&apos;s name, email, address and payment details, which
                go straight to Paddle, the tenant&apos;s ID, and how many extra
                emails to charge for. No end-user data.
              </td>
            </tr>
          </tbody>
        </table>
        <p>
          We don&apos;t share personal data with anyone else unless the law
          requires it, or to protect the service and its users from fraud or
          abuse. Where the law allows, we tell the affected tenant first.
        </p>
      </>
    ),
  },
  {
    id: "retention",
    title: "How long we keep it",
    body: (
      <>
        <table>
          <thead>
            <tr>
              <th>Data</th>
              <th>Kept for</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Tenant accounts and end-user accounts</td>
              <td>Until deleted</td>
            </tr>
            <tr>
              <td>Accounts whose email was never confirmed</td>
              <td>{LEGAL.ACCOUNT_DELETION_DAYS} days</td>
            </tr>
            <tr>
              <td>Closed tenant accounts, with their end users</td>
              <td>Deleted {LEGAL.ACCOUNT_DELETION_DAYS} days after closing</td>
            </tr>
            <tr>
              <td>Website visits</td>
              <td>
                The count that tells visitors apart: 2 days. Totals without
                personal data: no limit
              </td>
            </tr>
            <tr>
              <td>Sign-in records (the security log)</td>
              <td>{LEGAL.SECURITY_LOG_RETENTION}, then deleted</td>
            </tr>
            <tr>
              <td>Sign-ins checked through the risk check API</td>
              <td>{LEGAL.SECURITY_LOG_RETENTION}, then deleted</td>
            </tr>
            <tr>
              <td>Remembered devices</td>
              <td>Deleted after {LEGAL.SECURITY_LOG_RETENTION} unused</td>
            </tr>
            <tr>
              <td>IP addresses you last signed in from</td>
              <td>Deleted after 90 days unused</td>
            </tr>
            <tr>
              <td>Which users were active this month (for plan limits)</td>
              <td>Deleted when the month ends; only the total is kept</td>
            </tr>
            <tr>
              <td>Sessions, with the browser and IP address of each</td>
              <td>Deleted within a day of expiring</td>
            </tr>
            <tr>
              <td>Events we sent to an app&apos;s own server (webhooks)</td>
              <td>30 days, or until the user is deleted</td>
            </tr>
            <tr>
              <td>One-time codes</td>
              <td>Deleted within a day of expiring</td>
            </tr>
            <tr>
              <td>Database backups</td>
              <td>30 days (server disk snapshots: 7 days)</td>
            </tr>
            <tr>
              <td>Server logs</td>
              <td>Rotated and deleted, normally within 8 weeks</td>
            </tr>
          </tbody>
        </table>
        <p>
          When a tenant deletes an end user, the account, its sessions, devices,
          last sign-in addresses and codes are deleted straight away. The
          user&apos;s sign-in records lose the link to the account, the IP
          address, the browser and the location. What is left only shows the
          tenant that a sign-in happened, and is deleted when it reaches{" "}
          {LEGAL.SECURITY_LOG_RETENTION}. When an app deletes a user from the
          risk check, all their checks are deleted straight away. Deleted data
          disappears from backups as they expire.
        </p>
      </>
    ),
  },
  {
    id: "security",
    title: "How we protect it",
    body: (
      <>
        <ul>
          <li>All traffic is encrypted with HTTPS.</li>
          <li>
            Passwords are hashed with Argon2id; two-factor secrets and token
            signing keys are encrypted.
          </li>
          <li>
            Each tenant&apos;s data is isolated by row-level security in the
            database, so one app&apos;s requests can&apos;t read another&apos;s
            users.
          </li>
          <li>
            Backups are kept in private, encrypted storage, and access to the
            servers is restricted.
          </li>
        </ul>
        <p>
          No system is perfectly secure. If a breach affects personal data, we
          will tell affected tenants without undue delay, with what we know and
          what we are doing about it, so they can inform their users.
        </p>
      </>
    ),
  },
  {
    id: "your-rights",
    title: "Your rights",
    body: (
      <>
        <p>
          Depending on where you live, you may have the right to see the data we
          hold about you, correct it, delete it, get a copy, or object to or
          restrict how it is used.
        </p>
        <ul>
          <li>
            <strong>End users:</strong> contact the app you signed up to. It
            controls your account and can delete it from its dashboard. If you
            contact us instead, we will pass your request to that app and help
            it respond.
          </li>
          <li>
            <strong>Tenants:</strong> email {mail}. We answer within 30 days.
            Deleting a tenant account deletes all its end users and their data.
          </li>
        </ul>
        <p>
          You can also complain to the data-protection authority where you live.
        </p>
      </>
    ),
  },
  {
    id: "children",
    title: "Children",
    body: (
      <p>
        The dashboard is for businesses and developers, not for children. Apps
        that use SentinelAuth are responsible for meeting the rules for children
        in their own audience.
      </p>
    ),
  },
  {
    id: "changes",
    title: "Changes to this policy",
    body: (
      <p>
        When we change this policy we update the date at the top. If a change
        matters, such as a new provider or a new use of data, we email tenants
        at least 30 days before it takes effect.
      </p>
    ),
  },
  {
    id: "contact",
    title: "Contact",
    body: (
      <p>
        Questions or requests: {mail}. See also our{" "}
        <Link href="/terms">Terms of Service</Link>.
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" summary={summary} sections={sections} />
  );
}
