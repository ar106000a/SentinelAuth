import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Providers } from "./providers";

// Self-hosted (app/fonts, SIL Open Font License) so builds never depend on
// Google Fonts being reachable.
const geistSans = localFont({
  src: "./fonts/geist-latin-wght.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
});

const geistMono = localFont({
  src: "./fonts/geist-mono-latin-wght.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: {
    default: "Ledgerline · Invoicing for independent studios",
    template: "%s · Ledgerline",
  },
  description:
    "Send invoices, chase late payments and see cash flow at a glance. A SentinelAuth reference app.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
