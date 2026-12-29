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
