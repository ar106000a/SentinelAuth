import type { Metadata } from "next";
import { Hero } from "@/components/marketing/Hero";
import { HowItWorks } from "@/components/marketing/HowItWorks";
import { SetupSection } from "@/components/marketing/SetupSection";
import { FeatureGrid } from "@/components/marketing/FeatureGrid";
import { SecuritySection } from "@/components/marketing/SecuritySection";
import { CtaSection } from "@/components/marketing/CtaSection";
import { SITE_URL } from "@/lib/env";

export const metadata: Metadata = {
  title: "SentinelAuth · Authentication that scores every login",
  alternates: { canonical: "/" },
};

/** Tells Google the name to show above the address in its results. */
const WEBSITE = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "SentinelAuth",
  url: `${SITE_URL}/`,
};

export default function LandingPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(WEBSITE) }}
      />
      <Hero />
      <HowItWorks />
      <SetupSection />
      <FeatureGrid />
      <SecuritySection />
      <CtaSection />
    </>
  );
}
