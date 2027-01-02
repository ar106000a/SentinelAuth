/**
 * The files that the quickstart in docs-site and the setup command
 * (packages/create-sentinelauth) give people, by the path they go to.
 * Together they are a complete app, so test them as one when you change any.
 */
export const API_URL = "https://api.sentinelauth.org";

export const NEXT_FILES = {
  ".env.local": `
NEXT_PUBLIC_SENTINEL_API_URL=${API_URL}
NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY=pk_your_key
SENTINEL_JWKS_URL=${API_URL}/tenants/your-tenant-id/.well-known/jwks.json
`,

  "app/layout.tsx": `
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
`,

  "app/login/page.tsx": `
"use client";
import { SentinelAuthLoginFlow, useAuth } from "@sentinelauth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function LoginPage() {
  const router = useRouter();
  const { isSignedIn } = useAuth();

  // Runs after signing in, and for people who already were.
  useEffect(() => {
    if (isSignedIn) router.replace("/dashboard");
  }, [isSignedIn, router]);

  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Sign in</h1>
      <SentinelAuthLoginFlow
        onForgotPassword={() => router.push("/forgot-password")}
      />
      <p>
        New here? <Link href="/signup">Create an account</Link>
      </p>
    </main>
  );
}
`,

  "app/signup/page.tsx": `
"use client";
import { SentinelAuthRegisterFlow } from "@sentinelauth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function SignupPage() {
  const router = useRouter();
  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Create an account</h1>
      <SentinelAuthRegisterFlow onSuccess={() => router.push("/login")} />
      <p>
        Already have an account? <Link href="/login">Sign in</Link>
      </p>
    </main>
  );
}
`,

  "app/forgot-password/page.tsx": `
"use client";
import { SentinelAuthPasswordResetFlow } from "@sentinelauth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function ForgotPasswordPage() {
  const router = useRouter();
  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Reset your password</h1>
      <SentinelAuthPasswordResetFlow onSuccess={() => router.push("/login")} />
      <p>
        <Link href="/login">Back to sign in</Link>
      </p>
    </main>
  );
}
`,

  "app/dashboard/layout.tsx": `
"use client";
import { RequireAuth } from "@sentinelauth/react";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth fallback={<p>Loading…</p>} redirectTo="/login">
      {children}
    </RequireAuth>
  );
}
`,

  "app/dashboard/page.tsx": `
"use client";
import { SentinelAuthLogoutButton, useAuth } from "@sentinelauth/react";
import Link from "next/link";
import { useState } from "react";

export default function Dashboard() {
  const { user, getToken } = useAuth();
  const [profile, setProfile] = useState("");

  async function loadProfile() {
    const token = await getToken();
    const res = await fetch("/api/me", {
      headers: { Authorization: \`Bearer \${token}\` },
    });
    setProfile(JSON.stringify(await res.json()));
  }

  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Dashboard</h1>
      <p>Signed in as {user?.email}</p>
      <button onClick={loadProfile}>Load my profile</button>
      <p>{profile}</p>
      <p>
        <Link href="/dashboard/security">Two-factor authentication</Link>
      </p>
      <SentinelAuthLogoutButton label="Sign out" />
    </main>
  );
}
`,

  "app/dashboard/security/page.tsx": `
"use client";
import {
  SentinelAuthMfaDisable,
  SentinelAuthMfaSetup,
  SentinelAuthRecoveryCodes,
  useSentinelAuth,
} from "@sentinelauth/react";
import Link from "next/link";
import { useEffect, useState } from "react";

export default function SecurityPage() {
  const { getMfaStatus } = useSentinelAuth();
  const [mfa, setMfa] = useState<"loading" | "on" | "off" | "error">("loading");

  useEffect(() => {
    getMfaStatus()
      .then(({ mfaEnabled }) => setMfa(mfaEnabled ? "on" : "off"))
      .catch(() => setMfa("error"));
  }, [getMfaStatus]);

  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Two-factor authentication</h1>
      {mfa === "loading" && <p>Loading…</p>}
      {mfa === "error" && <p>Couldn&apos;t load this. Reload the page to try again.</p>}
      {mfa === "off" && (
        <>
          <p>Ask for a code from an authenticator app each time you sign in.</p>
          <SentinelAuthMfaSetup onSuccess={() => setMfa("on")} />
        </>
      )}
      {mfa === "on" && (
        <>
          <p>It&apos;s on. Recovery codes let you in if you lose your phone.</p>
          <SentinelAuthRecoveryCodes />
          <p>To turn it off, enter your password and a current code.</p>
          <SentinelAuthMfaDisable onSuccess={() => setMfa("off")} />
        </>
      )}
      <p>
        <Link href="/dashboard">Back to the dashboard</Link>
      </p>
    </main>
  );
}
`,

  "app/api/me/route.ts": `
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
`,
} as const;

/**
 * What changes when the app's own server keeps the session. The same files are
 * in packages/nextjs/example, and a test there compares them.
 */
export const SERVER_FILES = {
  ".env.local": `
SENTINEL_SECRET_KEY=sk_your_key
`,

  "app/api/auth/[...sentinel]/route.ts": `
export { GET, POST } from "@sentinelauth/nextjs";
`,

  "proxy.ts": `
import { sentinelProxy } from "@sentinelauth/nextjs";

// Keeps people signed in. On Next.js 15 this file is middleware.ts, and the
// function is called middleware.
export const proxy = sentinelProxy();

export const config = {
  matcher: ["/((?!api/auth|_next/static|_next/image|favicon.ico).*)"],
};
`,

  "app/layout.tsx": `
import { SentinelAuthProvider } from "@sentinelauth/nextjs/client";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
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
`,

  "app/login/page.tsx": `
import { auth } from "@sentinelauth/nextjs";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  // The server decides here too. If this page asked useAuth() and the dashboard
  // auth(), they could disagree and send people back and forth.
  if (await auth()) redirect("/dashboard");

  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Sign in</h1>
      <LoginForm />
      <p>
        New here? <Link href="/signup">Create an account</Link>
      </p>
    </main>
  );
}
`,

  "app/login/login-form.tsx": `
"use client";
import { SentinelAuthLoginFlow } from "@sentinelauth/react";
import { useRouter } from "next/navigation";

// Loads the page afresh: Next.js may have fetched it before the sign-in.
const enter = () => window.location.assign("/dashboard");

export function LoginForm() {
  const router = useRouter();
  return (
    <SentinelAuthLoginFlow
      onSuccess={enter}
      onForgotPassword={() => router.push("/forgot-password")}
    />
  );
}
`,

  "app/dashboard/page.tsx": `
import { auth } from "@sentinelauth/nextjs";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignOut } from "./sign-out";

export default async function Dashboard() {
  const session = await auth();
  if (!session) redirect("/login");

  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Dashboard</h1>
      <p>Signed in as {session.user.email}</p>
      <p>
        <Link href="/dashboard/security">Two-factor authentication</Link>
      </p>
      <SignOut />
    </main>
  );
}
`,

  "app/dashboard/sign-out.tsx": `
"use client";
import { SentinelAuthLogoutButton } from "@sentinelauth/react";

// Loads the next page afresh, so that nothing of the signed-in pages is left.
const leave = () => window.location.assign("/login");

export function SignOut() {
  return (
    <SentinelAuthLogoutButton
      label="Sign out"
      onSuccess={leave}
      onError={leave}
    />
  );
}
`,
} as const;

/** The same pages without a framework, for a bundler such as Vite. */
export const PLAIN_FILES = {
  "auth.js": `
import { SentinelAuth } from "@sentinelauth/sdk";
import "@sentinelauth/sdk/components";

export const auth = new SentinelAuth({
  apiUrl: "${API_URL}",
  publishableKey: "pk_your_key",
});
`,

  "login.html": `
<h1>Sign in</h1>
<sentinel-auth-flow></sentinel-auth-flow>
<p><a href="/signup.html">Create an account</a></p>

<script type="module">
  import { auth } from "./auth.js";

  const flow = document.querySelector("sentinel-auth-flow");
  flow.setSdk(auth);
  flow.addEventListener("sentinel-auth-complete", () => location.assign("/account.html"));
  flow.addEventListener("sentinel-forgot-password-requested", () => location.assign("/forgot-password.html"));

  await auth.ready; // restores a returning user's session
  if (auth.isAuthenticated()) location.assign("/account.html");
</script>
`,

  "signup.html": `
<h1>Create an account</h1>
<sentinel-auth-register-flow></sentinel-auth-register-flow>
<p><a href="/login.html">Sign in instead</a></p>

<script type="module">
  import { auth } from "./auth.js";

  const flow = document.querySelector("sentinel-auth-register-flow");
  flow.setSdk(auth);
  flow.addEventListener("sentinel-register-complete", () => location.assign("/login.html"));
</script>
`,

  "forgot-password.html": `
<h1>Reset your password</h1>
<sentinel-auth-password-reset-flow></sentinel-auth-password-reset-flow>
<p><a href="/login.html">Back to sign in</a></p>

<script type="module">
  import { auth } from "./auth.js";

  const flow = document.querySelector("sentinel-auth-password-reset-flow");
  flow.setSdk(auth);
  flow.addEventListener("sentinel-password-reset-complete", () => location.assign("/login.html"));
</script>
`,

  "account.html": `
<h1>Your account</h1>
<p id="email"></p>
<h2>Two-factor authentication</h2>
<div id="two-factor"></div>
<button id="sign-out">Sign out</button>

<script type="module">
  import { auth } from "./auth.js";

  await auth.ready;
  if (!auth.isAuthenticated()) location.replace("/login.html");
  document.getElementById("email").textContent = auth.getUser()?.email ?? "";

  // Shows the form to turn two-factor on or off, whichever applies.
  async function showTwoFactor() {
    const { mfaEnabled } = await auth.getMfaStatus();
    const name = mfaEnabled ? "mfa-disable" : "mfa-setup";
    const form = document.createElement(\`sentinel-auth-\${name}\`);
    form.setSdk(auth);
    form.addEventListener(\`sentinel-\${name}-complete\`, showTwoFactor);
    const codes = document.createElement("sentinel-auth-recovery-codes");
    codes.setSdk(auth); // stays empty while two-factor is off
    document.getElementById("two-factor").replaceChildren(codes, form);
  }
  if (auth.isAuthenticated()) await showTwoFactor();

  document.getElementById("sign-out").onclick = async () => {
    await auth.logout().catch(() => {}); // the local session ends either way
    location.assign("/login.html");
  };
</script>
`,
} as const;
