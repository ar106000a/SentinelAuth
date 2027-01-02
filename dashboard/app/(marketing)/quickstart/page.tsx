import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Snippet, trimCode } from "@/components/marketing/Snippet";
import { DASHBOARD_URL } from "@/lib/env";
import {
  API_URL,
  NEXT_FILES,
  PLAIN_FILES,
  SERVER_FILES,
} from "@/lib/quickstart-files";
import { setupCommand } from "@/lib/setup-command";
import { SITE } from "@/lib/site";
import { sourceTokens } from "@/lib/source-tokens";

export const metadata: Metadata = {
  title: "Quickstart · SentinelAuth",
  description:
    "Add risk-aware sign-in to a React or Next.js app with hosted SentinelAuth in about ten minutes.",
  alternates: { canonical: "/quickstart" },
};

function SourceFile({ path, code }: { path: string; code: string }) {
  return (
    <Snippet
      file={path}
      code={code}
      tokens={sourceTokens(path, trimCode(code))}
    />
  );
}

function NextFile({ path }: { path: keyof typeof NEXT_FILES }) {
  return <SourceFile path={path} code={NEXT_FILES[path]} />;
}

function PlainFile({ path }: { path: keyof typeof PLAIN_FILES }) {
  return <SourceFile path={path} code={PLAIN_FILES[path]} />;
}

function ServerFile({ path }: { path: keyof typeof SERVER_FILES }) {
  return <SourceFile path={path} code={SERVER_FILES[path]} />;
}

interface Step {
  id: string;
  title: string;
  body: ReactNode;
}

const steps: Step[] = [
  {
    id: "account",
    title: "Create your account and copy your values",
    body: (
      <>
        <p>
          <Link href={`${DASHBOARD_URL}/register`}>Sign up</Link> and enter the
          code we email you. If the dashboard then offers to set up a custom
          domain, press <strong>Skip for now</strong>. You don&apos;t need one
          to start.
        </p>
        <p>
          Open <strong>API keys</strong>. Under{" "}
          <strong>Values for your app</strong> is a block to copy for step 3:
        </p>
        <ul>
          <li>the address of our API;</li>
          <li>
            your <strong>publishable key</strong> (<code>pk_…</code>), for your
            browser code;
          </li>
          <li>
            your <strong>JWKS URL</strong>, which contains your{" "}
            <strong>tenant ID</strong>. Your backend uses it to check access
            tokens.
          </li>
        </ul>
        <p>
          The <strong>secret key</strong> (<code>sk_…</code>) is shown once,
          when you sign up. Keep it in your password manager; this guide
          doesn&apos;t need it, and it must never be in browser code.
        </p>
      </>
    ),
  },
  {
    id: "origins",
    title: "Allow your app's address",
    body: (
      <>
        <p>
          In <strong>Settings → Allowed origins</strong>, add every address your
          app runs on, for example <code>http://localhost:3000</code> while you
          develop and <code>https://app.example.com</code> in production.
          Requests from any other site are refused.
        </p>
        <p>
          Origins must match exactly (scheme, host and port) and use{" "}
          <code>https</code>, except <code>localhost</code> and{" "}
          <code>127.0.0.1</code>.
        </p>
      </>
    ),
  },
  {
    id: "install",
    title: "Install the package",
    body: (
      <>
        <p>
          This guide uses Next.js (App Router). Plain React works the same way;
          for other stacks, see <a href="#without-react">Without React</a>.
        </p>
        <Snippet code="npm install @sentinelauth/react" />
        <p>
          Paste the block you copied in step 1. It looks like this, with your
          own key and tenant ID filled in:
        </p>
        <Snippet
          file=".env.local"
          code={NEXT_FILES[".env.local"]}
          language="env"
        />
      </>
    ),
  },
  {
    id: "provider",
    title: "Wrap your app in the provider",
    body: (
      <>
        <p>
          The provider restores a returning user&apos;s session on page load and
          shares the sign-in state with every component.
        </p>
        <NextFile path="app/layout.tsx" />
      </>
    ),
  },
  {
    id: "pages",
    title: "Add the sign-in pages",
    body: (
      <>
        <p>
          Three pages cover signed-out users. Copy each file as it is, then
          style the page around it; every component also takes an{" "}
          <code>appearance</code>.
        </p>

        <h3 id="login-page">Sign in</h3>
        <p>
          One component runs the whole sign-in: password, Google if you turn it
          on, the risk check, and the page that asks for a code when a sign-in
          looks risky or the user has two-factor on. You don&apos;t build a
          separate code page.
        </p>
        <NextFile path="app/login/page.tsx" />

        <h3 id="signup-page">Sign up</h3>
        <p>
          Asks for an email and password, then for the code we email. Verified
          users go on to sign in. Someone who lost the code can get a new one
          here, or by signing in.
        </p>
        <NextFile path="app/signup/page.tsx" />

        <h3 id="forgot-password-page">Forgot password</h3>
        <p>
          Emails a code, then asks for it with the new password. You can link
          signed-in users here to change their password too.
        </p>
        <NextFile path="app/forgot-password/page.tsx" />
      </>
    ),
  },
  {
    id: "protect",
    title: "Protect pages and call your backend",
    body: (
      <>
        <p>
          <code>RequireAuth</code> shows its children only to signed-in users
          and sends everyone else to the sign-in page. In a layout, it covers
          every page below it.
        </p>
        <NextFile path="app/dashboard/layout.tsx" />
        <p>
          When you call your own backend, send the access token with the
          request. <code>getToken()</code> refreshes it when it is about to
          expire. This page also has the sign-out button.
        </p>
        <NextFile path="app/dashboard/page.tsx" />
      </>
    ),
  },
  {
    id: "two-factor",
    title: "Let users turn on two-factor",
    body: (
      <>
        <p>
          On this page users scan a QR code with an authenticator app to turn
          two-factor on, save their recovery codes, and can turn it off again.
          From then on, the sign-in page asks them for a code by itself, and
          takes a recovery code if they lost their phone.
        </p>
        <NextFile path="app/dashboard/security/page.tsx" />
      </>
    ),
  },
  {
    id: "verify",
    title: "Verify the token on your backend",
    body: (
      <>
        <p>
          Hiding pages in the browser is only for convenience. Your backend must
          check the access token on every request. Any JWT library can do it
          from your JWKS URL; here with{" "}
          <a href="https://github.com/panva/jose">jose</a> (
          <code>npm install jose</code>):
        </p>
        <NextFile path="app/api/me/route.ts" />
        <p>
          The library caches your public key and picks it by the token&apos;s{" "}
          <code>kid</code>, so if you ever rotate your signing key, nothing
          changes here. Prefer a fixed key? Copy the PEM public key from the
          same dashboard page instead.
        </p>
      </>
    ),
  },
  {
    id: "try",
    title: "Try it",
    body: (
      <>
        <ol>
          <li>
            Start your app, open <code>/signup</code> and create a user with a
            real email address.
          </li>
          <li>
            Sign in at <code>/login</code>. You land on <code>/dashboard</code>,
            and &quot;Load my profile&quot; returns your user from your own
            backend.
          </li>
          <li>
            Open <strong>Two-factor authentication</strong> on that page and
            turn it on. Sign out and in again: you&apos;re asked for a code.
          </li>
          <li>
            Sign out and try <strong>Forgot password</strong> on the sign-in
            page.
          </li>
          <li>
            In the SentinelAuth dashboard, open <strong>Audit logs</strong>: the
            sign-in is there with its risk score and IP address; open it to see
            the checks behind the score.
          </li>
          <li>
            Sign in again from another browser or network. The risk check weighs
            the new device and location, and asks for an emailed code when the
            score is high.
          </li>
        </ol>
      </>
    ),
  },
];

const nextSteps: { title: string; body: ReactNode }[] = [
  {
    title: "Sign in with Google",
    body: (
      <>
        Turn it on in <strong>Settings → Sign in with Google</strong>. The
        sign-in component then shows &quot;Continue with Google&quot;, with the
        same risk check.
      </>
    ),
  },
  {
    title: "Keep your own login",
    body: (
      <>
        Already have one? The <Link href="/risk-check">risk check API</Link>{" "}
        only scores its sign-ins. In beta.
      </>
    ),
  },
  {
    title: "Match your brand",
    body: (
      <>
        Pass <code>appearance</code> to the provider (colours, fonts, corner
        radius); every component follows it.
      </>
    ),
  },
  {
    title: "Your own auth domain",
    body: (
      <>
        Run sign-in on <code>auth.yourapp.com</code> and keep refresh tokens in
        HttpOnly cookies, whatever framework you use. A{" "}
        <Link href="/pricing">Pro</Link> feature, set up in{" "}
        <strong>Settings → Custom domain</strong>. With Next.js,{" "}
        <a href="#next-server">your own server</a> can keep them on any plan.
      </>
    ),
  },
  {
    title: "Risk settings",
    body: (
      <>
        In <strong>Settings</strong>, tune how strict the risk threshold is and
        what happens if the risk engine can&apos;t be reached.
      </>
    ),
  },
];

const tocItems = [
  { id: "command", label: "The quick way: one command" },
  ...steps.map((s, i) => ({ id: s.id, label: `${i + 1}. ${s.title}` })),
  { id: "next-server", label: "Next.js: keep sessions on your server" },
  { id: "without-react", label: "Without React" },
  { id: "production", label: "Before you go live" },
  { id: "next", label: "Next steps" },
];

export default function QuickstartPage() {
  return (
    <article className="mx-auto max-w-3xl px-6 py-16">
      <p className="text-caption uppercase tracking-wide">Quickstart</p>
      <h1 className="text-display-xl mt-2">
        Risk-aware sign-in in ten minutes
      </h1>
      <div className="legal-prose mt-4">
        <p>
          By the end of this guide your app has sign-up, sign-in with risk
          checks, password reset, two-factor authentication, protected pages,
          and a backend that verifies who is calling. Every page is here to
          copy. You need a React or Next.js app and Node 18 or later.
          SentinelAuth is hosted at <code>{API_URL}</code>; nothing to run
          yourself.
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
          {tocItems.map((item) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                className="text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              >
                {item.label}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <section
        id="command"
        aria-labelledby="command-title"
        className="mt-12 scroll-mt-24 border-t border-[var(--color-border)] pt-8"
      >
        <h2 id="command-title" className="text-display-md">
          The quick way: one command
        </h2>
        <div className="legal-prose mt-4">
          <p>
            <Link href={`${DASHBOARD_URL}/register`}>Sign up</Link>, then open{" "}
            <strong>API keys</strong>: the command is there with your key in it.
            Press <strong>Allow it</strong> below it, so that your app may run
            on <code>http://localhost:3000</code>.
          </p>
          <Snippet file="Terminal" code={setupCommand("pk_your_key")} />
          <ul>
            <li>
              <strong>In an empty folder</strong> you get a Next.js app with all
              the pages of this guide, ready to start.
            </li>
            <li>
              <strong>In your own project</strong> it installs the package, adds
              your settings and the pages you don&apos;t have yet. It never
              changes or replaces your code. What&apos;s left, such as which
              pages need sign-in, is written down in{" "}
              <code>SENTINELAUTH.md</code>. Your AI assistant (Claude Code,
              Cursor and so on) can follow that file, and so can you.
            </li>
          </ul>
          <p>
            Your code stays on your computer: the command only asks our API
            whether your key works. It needs Node 20 or later. The steps below
            do the same by hand.
          </p>
        </div>
      </section>

      {steps.map((s, i) => (
        <section
          key={s.id}
          id={s.id}
          aria-labelledby={`${s.id}-title`}
          className="mt-12 scroll-mt-24 border-t border-[var(--color-border)] pt-8"
        >
          <h2 id={`${s.id}-title`} className="text-display-md">
            <span className="text-data mr-3 text-[var(--color-text-tertiary)]">
              {i + 1}
            </span>
            {s.title}
          </h2>
          <div className="legal-prose mt-4">{s.body}</div>
        </section>
      ))}

      <section
        id="next-server"
        aria-labelledby="next-server-title"
        className="mt-12 scroll-mt-24 border-t border-[var(--color-border)] pt-8"
      >
        <h2 id="next-server-title" className="text-display-md">
          Next.js: keep sessions on your server
        </h2>
        <div className="legal-prose mt-4">
          <p>
            The steps above keep the refresh token in the browser&apos;s
            storage. With <code>@sentinelauth/nextjs</code>, your own Next.js
            server keeps it in an HttpOnly cookie on your domain, where page
            scripts can&apos;t read it, and server components can ask who is
            signed in. It works on every plan with Next.js 15 and 16. The
            sign-up, password and two-factor pages stay as they are.
          </p>
          <Snippet code="npm install @sentinelauth/nextjs" />
          <p>
            Your server signs in with your <strong>secret key</strong>. Add it
            next to the other settings, without <code>NEXT_PUBLIC_</code> in the
            name:
          </p>
          <Snippet
            file=".env.local"
            code={SERVER_FILES[".env.local"]}
            language="env"
          />
          <p>One route handles sign-in, at exactly this path:</p>
          <ServerFile path="app/api/auth/[...sentinel]/route.ts" />
          <p>The proxy renews sessions before a page is made:</p>
          <ServerFile path="proxy.ts" />
          <p>In the layout, only the import changes:</p>
          <ServerFile path="app/layout.tsx" />
          <p>
            Pages can now check the session on the server. <code>auth()</code>{" "}
            works in route handlers and server actions too, and replaces{" "}
            <code>RequireAuth</code> and the token check of step 8.
          </p>
          <ServerFile path="app/dashboard/page.tsx" />
          <ServerFile path="app/dashboard/sign-out.tsx" />
          <p>
            Let the sign-in page ask the server as well. If it asked the
            browser, the two could disagree and send people back and forth.
          </p>
          <ServerFile path="app/login/page.tsx" />
          <ServerFile path="app/login/login-form.tsx" />
          <p>
            <strong>In production</strong>, your server has to tell us each
            visitor&apos;s address. On Vercel it does so by itself. Elsewhere,
            set <code>SENTINEL_VISITOR_IP</code>; until then, sign-in stops with
            an error that names the setting. The{" "}
            <a
              href={`${SITE.GITHUB_URL}/tree/main/packages/nextjs#in-production-say-where-the-visitors-address-is`}
            >
              README
            </a>{" "}
            has the values for Cloudflare, nginx and others.
          </p>
        </div>
      </section>

      <section
        id="without-react"
        aria-labelledby="without-react-title"
        className="mt-12 scroll-mt-24 border-t border-[var(--color-border)] pt-8"
      >
        <h2 id="without-react-title" className="text-display-md">
          Without React
        </h2>
        <div className="legal-prose mt-4">
          <p>
            <code>@sentinelauth/sdk</code> has the same sign-in as plain Web
            Components that work in any page built with a bundler such as Vite (
            <code>npm install @sentinelauth/sdk</code>):
          </p>
          <p>Create the client once, with your own publishable key:</p>
          <PlainFile path="auth.js" />
          <p>Then one file per page:</p>
          <PlainFile path="login.html" />
          <PlainFile path="signup.html" />
          <PlainFile path="forgot-password.html" />
          <p>
            The account page is for signed-in users: two-factor on or off, and
            signing out.
          </p>
          <PlainFile path="account.html" />
          <p>
            Get a token for your backend with{" "}
            <code>await auth.getValidAccessToken()</code> and{" "}
            <a href="#verify">verify it</a> the same way. The{" "}
            <a href={`${SITE.GITHUB_URL}/tree/main/sdk#readme`}>SDK README</a>{" "}
            lists every component, event and theme variable.
          </p>
        </div>
      </section>

      <section
        id="production"
        aria-labelledby="production-title"
        className="mt-12 scroll-mt-24 border-t border-[var(--color-border)] pt-8"
      >
        <h2 id="production-title" className="text-display-md">
          Before you go live
        </h2>
        <div className="legal-prose mt-4">
          <ul>
            <li>
              Add your production address (<code>https://…</code>) to{" "}
              <strong>Allowed origins</strong>, and remove{" "}
              <code>localhost</code> if you no longer need it.
            </li>
            <li>
              Only the publishable key (<code>pk_…</code>) belongs in browser
              code. If a secret key was ever shipped to a browser, roll it on
              the API keys page; the old one keeps working for 24 hours.
            </li>
            <li>
              <a href="#verify">Verify the access token</a> on every backend
              request.
            </li>
            <li>
              If your own server signs people in with the secret key (
              <code>sk_…</code>) and without <code>@sentinelauth/nextjs</code>,
              send each visitor&apos;s address in the{" "}
              <code>X-SentinelAuth-Client-IP</code> header. Send the
              visitor&apos;s, not your proxy&apos;s. Without it, SentinelAuth
              can&apos;t tell your visitors apart, so it can&apos;t block
              password guessing or notice sign-ins from unusual places.
            </li>
            <li>
              Read <Link href="/edge-cases">when a real user looks risky</Link>:
              what happens with VPNs, travel, new phones and when our risk
              engine is down.
            </li>
            <li>
              Link your privacy policy: SentinelAuth processes your users&apos;
              sign-in data on your behalf (see our{" "}
              <Link href="/privacy">Privacy Policy</Link>).
            </li>
          </ul>
        </div>
      </section>

      <section
        id="next"
        aria-labelledby="next-title"
        className="mt-12 scroll-mt-24 border-t border-[var(--color-border)] pt-8"
      >
        <h2 id="next-title" className="text-display-md">
          Next steps
        </h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {nextSteps.map((n) => (
            <div
              key={n.title}
              className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5"
            >
              <h3 className="text-body font-medium text-[var(--color-text-primary)]">
                {n.title}
              </h3>
              <p className="legal-prose mt-2">{n.body}</p>
            </div>
          ))}
        </div>
        <div className="legal-prose mt-8">
          <p>
            Stuck? <Link href="/contact">Get in touch</Link> or open an issue on{" "}
            <a href={SITE.GITHUB_URL}>GitHub</a>.{" "}
            {SITE.STATUS_URL && (
              <>
                Service status is on our{" "}
                <a href={SITE.STATUS_URL}>status page</a>.
              </>
            )}
          </p>
        </div>
      </section>
    </article>
  );
}
