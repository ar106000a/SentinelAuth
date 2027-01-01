import Link from "next/link";
import { LogoMark } from "@/components/brand/LogoMark";
import { Github, Twitter, Linkedin } from "lucide-react";
import { SITE } from "@/lib/site";

const FOOTER_COLUMNS = [
  {
    heading: "Product",
    links: [
      { href: "/#features", label: "Features" },
      { href: "/#how-it-works", label: "How it works" },
      { href: "/quickstart", label: "Quickstart" },
      { href: "/risk-check", label: "Risk check API" },
      { href: "/webhooks", label: "Webhooks" },
      { href: "/edge-cases", label: "Edge cases" },
      { href: "/pricing", label: "Pricing" },
      { href: "/#security", label: "Security" },
    ],
  },
  {
    heading: "Company",
    links: [
      { href: "/about", label: "About" },
      { href: "/contact", label: "Contact" },
      ...(SITE.STATUS_URL ? [{ href: SITE.STATUS_URL, label: "Status" }] : []),
    ],
  },
  {
    heading: "Legal",
    links: [
      { href: "/privacy", label: "Privacy Policy" },
      { href: "/terms", label: "Terms of Service" },
      { href: "/refunds", label: "Refund Policy" },
    ],
  },
];

// Profiles set to null in lib/site.ts are hidden: a dead link is worse than
// none.
const SOCIAL_LINKS = [
  { icon: Github, href: SITE.GITHUB_PROFILE_URL, label: "GitHub" },
  { icon: Twitter, href: SITE.X_URL, label: "X (Twitter)" },
  { icon: Linkedin, href: SITE.LINKEDIN_URL, label: "LinkedIn" },
].filter((s): s is typeof s & { href: string } => Boolean(s.href));

export function MarketingFooter() {
  return (
    <footer className="border-t border-[var(--color-border)]">
      <div className="mx-auto max-w-6xl px-6 py-14">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <span className="text-display-md flex items-center gap-2.5">
              <LogoMark className="h-7 w-7" />
              SentinelAuth
            </span>
            <p className="text-caption mt-3 max-w-xs">
              Authentication that scores every login, not just gates it.
            </p>
          </div>

          {FOOTER_COLUMNS.map((column) => (
            <div key={column.heading}>
              <h3 className="text-caption uppercase tracking-wide">
                {column.heading}
              </h3>
              <ul className="mt-3 space-y-2">
                {column.links.map((link) => (
                  <li key={link.label}>
                    <Link
                      href={link.href}
                      className="text-body text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-12 flex flex-col-reverse items-center justify-between gap-4 border-t border-[var(--color-border)] pt-6 sm:flex-row">
          <p className="text-caption">
            © {new Date().getFullYear()} SentinelAuth. All rights reserved.
          </p>
          <div className="flex items-center gap-4">
            {SOCIAL_LINKS.map((social) => (
              <a
                key={social.label}
                href={social.href}
                aria-label={social.label}
                className="text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              >
                <social.icon className="h-4 w-4" />
              </a>
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
}
