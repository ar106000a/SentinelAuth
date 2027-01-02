import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { buttonVariants } from "@/components/ui/Button";
import { getPricingStatus } from "@/lib/beta";
import { LEGAL } from "@/lib/legal";
import { SITE } from "@/lib/site";
import { DOCS_URL } from "@/lib/env";

export const metadata: Metadata = {
  title: "About · SentinelAuth",
  description:
    "Why SentinelAuth exists, how it is built, and who is behind it.",
  alternates: { canonical: "/about" },
};

// The copy follows the API's BETA_ENDS_AT switch.
export const dynamic = "force-dynamic";

const principles = [
  {
    title: "Ask only when it matters",
    body: "Every sign-in gets a risk score. People signing in as usual get straight in, and only the unusual ones are asked for a code. You choose where that line sits.",
  },
  {
    title: "Show the reasons",
    body: "A score nobody can explain isn't much use. The audit log records what was looked at for each sign-in, so you can see why someone was asked.",
  },
  {
    title: "Keep apps apart",
    body: "Each app's data is separated inside the database itself, not only in our code, and each app signs its tokens with its own key.",
  },
  {
    title: "Nothing hidden",
    body: "The code is open source under the MIT licence. Read it, report problems, or run it all on your own server for free.",
  },
];

const profiles = [
  { href: SITE.GITHUB_PROFILE_URL, label: "GitHub" },
  { href: SITE.LINKEDIN_URL, label: "LinkedIn" },
  { href: SITE.X_URL, label: "X" },
].filter((p): p is { href: string; label: string } => p.href !== null);

const linkClass =
  "font-medium text-[var(--color-text-primary)] underline underline-offset-4";

export default async function AboutPage() {
  const { phase } = await getPricingStatus();

  return (
    <div className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-display-xl text-balance">
        Sign-in that notices when something is off
      </h1>
      <p className="text-body mt-4 max-w-xl text-[var(--color-text-secondary)]">
        SentinelAuth handles sign-up, sign-in and two-factor for your app, and
        checks every sign-in for signs that it isn&apos;t really your user.
      </p>

      <section aria-labelledby="why" className="mt-14">
        <h2 id="why" className="text-display-md">
          Why it exists
        </h2>
        <div className="text-body mt-4 max-w-2xl space-y-4 text-[var(--color-text-secondary)]">
          <p>
            Most apps have two choices. Trust the password, and a stolen one is
            enough to get in. Or ask everyone for a code every time, and annoy
            the people who did nothing wrong.
          </p>
          <p>
            Large companies avoid this by looking at how each sign-in happens: a
            new device, an unlikely place, a burst of wrong passwords.
            SentinelAuth brings that check to small teams, without them having
            to build it.
          </p>
        </div>
      </section>

      <section aria-labelledby="principles" className="mt-14">
        <h2 id="principles" className="text-display-md">
          How we build it
        </h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {principles.map((p) => (
            <Card key={p.title} className="p-6">
              <h3 className="text-body font-medium text-[var(--color-text-primary)]">
                {p.title}
              </h3>
              <p className="text-body mt-2 text-[var(--color-text-secondary)]">
                {p.body}
              </p>
            </Card>
          ))}
        </div>
      </section>

      <section aria-labelledby="who" className="mt-14">
        <h2 id="who" className="text-display-md">
          Who is behind it
        </h2>
        <div className="text-body mt-4 max-w-2xl space-y-4 text-[var(--color-text-secondary)]">
          <p>
            SentinelAuth is a self-funded startup based in {LEGAL.JURISDICTION},
            founded in 2026 by {LEGAL.OPERATOR_NAME}, who built it and runs it.
            {phase !== "live" &&
              " It is in free public beta, and paid plans start when the beta ends."}
          </p>
          <p>
            When you{" "}
            <Link href="/contact" className={linkClass}>
              write in
            </Link>
            , the founder answers.
          </p>
          {profiles.length > 0 && (
            <ul className="flex flex-wrap gap-x-5 gap-y-2">
              {profiles.map((p) => (
                <li key={p.label}>
                  <a
                    href={p.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={linkClass}
                  >
                    {p.label}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <div className="mt-14 flex flex-wrap gap-3 border-t border-[var(--color-border)] pt-8">
        <Link
          href={`${DOCS_URL}/quickstart/`}
          className={buttonVariants({ size: "lg" })}
        >
          Read the quickstart
        </Link>
        <a
          href={SITE.GITHUB_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants({ variant: "outline", size: "lg" })}
        >
          View the source
        </a>
      </div>
    </div>
  );
}
