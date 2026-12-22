import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Snippet } from "@/components/marketing/Snippet";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Quickstart · SentinelAuth",
  description:
    "Add risk-aware sign-in to a React or Next.js app with hosted SentinelAuth in about ten minutes.",
};

const API_URL = "https://api.sentinelauth.org";

interface Step {
  id: string;
  title: string;
  body: ReactNode;
}

const steps: Step[] = [
  {
    id: "account",
    title: "Create your account and copy two values",
    body: (
      <>
        <p>
          <Link href="/register">Sign up</Link> and enter the code we email you.
          The dashboard then offers to set up a custom domain; press{" "}
          <strong>Skip for now</strong>. You don&apos;t need one to start.
        </p>
        <p>
          Open <strong>API keys</strong> and copy:
        </p>
        <ul>
          <li>
            the <strong>publishable key</strong> (<code>pk_…</code>), which goes
            in your browser code;
          </li>
          <li>
            the <strong>JWKS URL</strong>, which your backend uses to check
            access tokens.
          </li>
        </ul>
        <p>
          The <strong>secret key</strong> (<code>sk_…</code>) is shown once.
          Keep it in your password manager; this guide doesn&apos;t need it, and
          it must never be in browser code.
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
        <p>Put the two values in your environment:</p>
        <Snippet
          file=".env.local"
          code={`
NEXT_PUBLIC_SENTINEL_API_URL=${API_URL}
NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY=pk_your_key
# Used by your backend in step 7
SENTINEL_JWKS_URL=${API_URL}/tenants/your-tenant-id/.well-known/jwks.json
`}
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
        <Snippet
          file="app/layout.tsx"
          code={`
import { SentinelAuthProvider } from "@sentinelauth/react";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SentinelAuthProvider
          apiUrl={process.env.NEXT_PUBLIC_SENTINEL_API_URL!}
          publishableKey={process.env.NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY!}
        >
          {children}
        </SentinelAuthProvider>
      </body>
    </html>
  );
}
`}
        />
      </>
    ),
  },
  {
    id: "pages",
    title: "Add sign-in and sign-up pages",
    body: (
      <>
        <p>
          <code>SentinelAuthLoginFlow</code> runs the whole sign-in: password,
          the AI risk check, and an extra code when a sign-in looks risky or the
          user has turned on two-factor authentication.
        </p>
        <Snippet
          file="app/login/page.tsx"
          code={`
"use client";
import { SentinelAuthLoginFlow } from "@sentinelauth/react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  return (
    <main style={{ maxWidth: 400, margin: "4rem auto" }}>
      <h1>Sign in</h1>
      <SentinelAuthLoginFlow
        onSuccess={() => router.replace("/dashboard")}
        onForgotPassword={() => router.push("/forgot-password")}
      />
      <a href="/signup">Create an account</a>
    </main>
  );
}
`}
        />
        <p>
          Sign-up asks for an email and password, then for the code we email the
          user. Once they&apos;ve verified, send them to sign in.
        </p>
        <Snippet
          file="app/signup/page.tsx"
          code={`
"use client";
import { SentinelAuthRegisterFlow } from "@sentinelauth/react";
import { useRouter } from "next/navigation";

export default function SignupPage() {
  const router = useRouter();
  return (
    <main style={{ maxWidth: 400, margin: "4rem auto" }}>
      <h1>Create an account</h1>
      <SentinelAuthRegisterFlow onSuccess={() => router.push("/login")} />
    </main>
  );
}
`}
        />
        <p>
          <code>SentinelAuthPasswordResetFlow</code> works the same way for a{" "}
          <code>/forgot-password</code> page.
        </p>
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
          and sends everyone else to the sign-in page.
        </p>
        <Snippet
          file="app/dashboard/layout.tsx"
          code={`
"use client";
import { RequireAuth } from "@sentinelauth/react";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth fallback={<p>Loading…</p>} redirectTo="/login">
      {children}
    </RequireAuth>
  );
}
`}
        />
        <p>
          When you call your own backend, send the access token with the
          request. <code>getToken()</code> refreshes it when it is about to
          expire.
        </p>
        <Snippet
          file="app/dashboard/page.tsx"
          code={`
"use client";
import { useAuth, SentinelAuthLogoutButton } from "@sentinelauth/react";

export default function Dashboard() {
  const { user, getToken } = useAuth();

  async function loadProfile() {
    const token = await getToken();
    const res = await fetch("/api/me", {
      headers: { Authorization: \`Bearer \${token}\` },
    });
    console.log(await res.json());
  }

  return (
    <main>
      <p>Signed in as {user?.email}</p>
      <button onClick={loadProfile}>Load my profile</button>
      <SentinelAuthLogoutButton label="Sign out" />
    </main>
  );
}
`}
        />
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
        <Snippet
          file="app/api/me/route.ts"
          code={`
import { createRemoteJWKSet, jwtVerify } from "jose";

const jwks = createRemoteJWKSet(new URL(process.env.SENTINEL_JWKS_URL!));

export async function GET(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) {
    return Response.json({ error: "Not signed in" }, { status: 401 });
  }
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: "sentinelauth",
      algorithms: ["RS256"],
    });
    // payload.sub is the user's id; payload.email and payload.tenantId too.
    return Response.json({ userId: payload.sub, email: payload.email });
  } catch {
    return Response.json({ error: "Invalid or expired token" }, { status: 401 });
  }
}
`}
        />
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
    title: "Two-factor authentication",
    body: (
      <>
        Put <code>SentinelAuthMfaSetup</code> on an account page so users can
        add an authenticator app.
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
  ...steps.map((s, i) => ({ id: s.id, label: `${i + 1}. ${s.title}` })),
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
          By the end of this guide your app has sign-up, sign-in with adaptive
          risk checks and two-factor step-up, protected pages, and a backend
          that verifies who is calling. You need a React or Next.js app and Node
          18 or later. SentinelAuth is hosted at <code>{API_URL}</code>; nothing
          to run yourself.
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
          <Snippet
            file="index.html"
            code={`
<sentinel-auth-flow id="login"></sentinel-auth-flow>

<script type="module">
  import { SentinelAuth } from "@sentinelauth/sdk";
  import "@sentinelauth/sdk/components";

  const auth = new SentinelAuth({
    apiUrl: "${API_URL}",
    publishableKey: "pk_your_key",
  });

  const login = document.getElementById("login");
  login.setSdk(auth);
  login.addEventListener("sentinel-auth-complete", () => location.assign("/app"));

  await auth.ready; // restores a returning user's session
  if (auth.isAuthenticated()) location.assign("/app");
</script>
`}
          />
          <p>
            Get a token for your backend with{" "}
            <code>await auth.getValidAccessToken()</code> and verify it as in
            step 7. The{" "}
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
              Verify the access token on every backend request, as in step 7.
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
