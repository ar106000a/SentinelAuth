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
