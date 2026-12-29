import Link from "next/link";

export default function Home() {
  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Example</h1>
      <p>This page is the same for everyone.</p>
      <p>
        <Link href="/dashboard">Dashboard</Link> ·{" "}
        <Link href="/login">Sign in</Link> ·{" "}
        <Link href="/signup">Create an account</Link>
      </p>
    </main>
  );
}
