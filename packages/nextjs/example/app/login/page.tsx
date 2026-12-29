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
