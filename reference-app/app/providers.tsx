"use client";

import { SentinelAuthProvider } from "@sentinelauth/react";

const apiUrl = process.env.NEXT_PUBLIC_SENTINEL_API_URL;
const apiKey = process.env.NEXT_PUBLIC_SENTINEL_API_KEY;

// One provider for the whole app. `appearance` themes every SentinelAuth
// component to Ledgerline's brand through --sentinel-* CSS variables.
export function Providers({ children }: { children: React.ReactNode }) {
  if (!apiUrl || !apiKey) {
    return (
      <main
        style={{
          maxWidth: 560,
          margin: "4rem auto",
          fontFamily: "system-ui",
          lineHeight: 1.6,
        }}
      >
        <h1>SentinelAuth is not configured</h1>
        <p>
          Copy <code>reference-app/.env.example</code> to{" "}
          <code>.env.local</code>, set <code>NEXT_PUBLIC_SENTINEL_API_URL</code>{" "}
          and <code>NEXT_PUBLIC_SENTINEL_API_KEY</code>, then restart the dev
          server.
        </p>
      </main>
    );
  }

  return (
    <SentinelAuthProvider
      apiUrl={apiUrl}
      apiKey={apiKey}
      appearance={{
        variables: {
          fontFamily: "var(--font-geist-sans), system-ui, sans-serif",
          primaryColor: "#0f766e",
          primaryHoverColor: "#115e59",
          textColor: "#1c1917",
          mutedTextColor: "#78716c",
          borderColor: "#d6d3d1",
          errorColor: "#be123c",
          successColor: "#047857",
          backgroundColor: "transparent",
          borderRadius: "10px",
          spacing: "1.1rem",
          padding: "0",
          maxWidth: "100%",
        },
      }}
    >
      {children}
    </SentinelAuthProvider>
  );
}
