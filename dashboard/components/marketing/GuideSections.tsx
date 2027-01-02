import type { ReactNode } from "react";

export interface GuideSection {
  id: string;
  title: string;
  body: ReactNode;
}

/** A guide's list of contents and its sections. */
export function GuideSections({ sections }: { sections: GuideSection[] }) {
  return (
    <>
      <nav
        aria-label="Contents"
        className="mt-10 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-6"
      >
        <h2 className="text-caption font-medium uppercase tracking-wide">
          Contents
        </h2>
        <ol className="text-body mt-3 grid gap-1.5">
          {sections.map((s) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                className="text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              >
                {s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      {sections.map((s) => (
        <section
          key={s.id}
          id={s.id}
          aria-labelledby={`${s.id}-title`}
          className="mt-12 scroll-mt-24 border-t border-[var(--color-border)] pt-8"
        >
          <h2 id={`${s.id}-title`} className="text-display-md">
            {s.title}
          </h2>
          <div className="legal-prose mt-4">{s.body}</div>
        </section>
      ))}
    </>
  );
}
