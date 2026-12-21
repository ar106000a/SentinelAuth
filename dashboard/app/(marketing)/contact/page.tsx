import type { Metadata } from "next";
import { Card } from "@/components/ui/Card";
import { LEGAL } from "@/lib/legal";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Contact · SentinelAuth",
  description:
    "How to get help with SentinelAuth, report a bug or a vulnerability.",
};

interface Channel {
  title: string;
  body: string;
  href: string;
  linkLabel: string;
}

const channels: Channel[] = [
  {
    title: "Support and account questions",
    body: "Help with setup, your tenant, data requests or anything account-related. Replies usually within two working days during the beta.",
    href: `mailto:${LEGAL.CONTACT_EMAIL}`,
    linkLabel: LEGAL.CONTACT_EMAIL,
  },
  {
    title: "Bugs and feature requests",
    body: "Found something broken or missing? Open an issue so others can follow it too. Please leave out keys, tokens and personal data.",
    href: `${SITE.GITHUB_URL}/issues`,
    linkLabel: "GitHub issues",
  },
  {
    title: "Security vulnerabilities",
    body: "Please don't open a public issue. Report privately through GitHub's security advisories; these get priority.",
    href: `${SITE.GITHUB_URL}/security/advisories/new`,
    linkLabel: "Report a vulnerability",
  },
  ...(SITE.STATUS_URL
    ? [
        {
          title: "Service status",
          body: "Is something down? Live uptime for the API, dashboard and demo, and any ongoing incident.",
          href: SITE.STATUS_URL,
          linkLabel: "Status page",
        },
      ]
    : []),
];

export default function ContactPage() {
  return (
    <div className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-display-xl">Contact</h1>
      <p className="text-body mt-4 max-w-xl text-[var(--color-text-secondary)]">
        SentinelAuth is in public beta, built and run by an independent
        developer. Pick the channel that fits and you&apos;ll get a reply.
      </p>

      <div className="mt-10 grid gap-4 sm:grid-cols-2">
        {channels.map((c) => (
          <Card key={c.title} className="flex flex-col p-6">
            <h2 className="text-display-md text-[1.125rem]">{c.title}</h2>
            <p className="text-body mt-2 flex-1 text-[var(--color-text-secondary)]">
              {c.body}
            </p>
            <a
              href={c.href}
              className="text-body mt-4 break-all font-medium text-[var(--color-text-primary)] underline underline-offset-4"
            >
              {c.linkLabel}
            </a>
          </Card>
        ))}
      </div>
    </div>
  );
}
