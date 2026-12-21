import type { ReactNode } from "react";
import { LEGAL } from "@/lib/legal";

export interface LegalSection {
  id: string;
  title: string;
  body: ReactNode;
}

/**
 * Long-form layout shared by the Terms and Privacy pages: title, date, a
 * plain-language summary, a table of contents and numbered sections.
 */
export function LegalPage({
  title,
  summary,
  sections,
}: {
  title: string;
  summary: ReactNode;
  sections: LegalSection[];
}) {
  return (
    <article className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-display-xl">{title}</h1>
      <p className="text-caption mt-3">
        Last updated <span className="text-data">{LEGAL.LAST_UPDATED}</span>
      </p>

      <section
        aria-labelledby="short-version"
        className="mt-10 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-6"
      >
        <h2 id="short-version" className="text-display-md">
          The short version
        </h2>
        <div className="legal-prose mt-3">{summary}</div>
        <p className="text-caption mt-4">
          This summary helps you read the full text below; the full text is what
          applies.
        </p>
      </section>

      <nav aria-label="Contents" className="mt-10">
        <h2 className="text-caption font-medium uppercase tracking-wide">
          Contents
        </h2>
        <ol className="text-body mt-3 grid gap-1.5 sm:grid-cols-2">
          {sections.map((s, i) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                className="text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              >
                <span className="text-data mr-2 text-[var(--color-text-tertiary)]">
                  {i + 1}.
                </span>
                {s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      {sections.map((s, i) => (
        <section
          key={s.id}
          id={s.id}
          aria-labelledby={`${s.id}-title`}
          className="mt-12 scroll-mt-24 border-t border-[var(--color-border)] pt-8"
        >
          <h2 id={`${s.id}-title`} className="text-display-md">
            <span className="text-data mr-3 text-[var(--color-text-tertiary)]">
              {i + 1}
            </span>
            {s.title}
          </h2>
          <div className="legal-prose mt-4">{s.body}</div>
        </section>
      ))}
    </article>
  );
}
