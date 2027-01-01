"use client";

import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { cn } from "@/lib/cn";

export interface Tab<T extends string> {
  value: T;
  label: string;
  /** A dot for something unfinished in the tab, with these words for it. */
  note?: string;
}

/**
 * The row of tabs. Every <TabPanel> stays mounted, so what is typed in one
 * is still there after a look at another.
 */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
}: {
  label: string;
  tabs: readonly Tab<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // On a phone the open tab can be past the edge, after a link to it.
  useEffect(() => {
    const row = ref.current;
    const tab = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!row || !tab) return;
    const { left, right } = tab.getBoundingClientRect();
    const edge = row.getBoundingClientRect();
    if (left < edge.left) row.scrollLeft += left - edge.left - 16;
    if (right > edge.right) row.scrollLeft += right - edge.right + 16;
  }, [value]);

  const onKeyDown = (e: KeyboardEvent) => {
    const at = tabs.findIndex((t) => t.value === value);
    const next =
      e.key === "ArrowRight"
        ? (at + 1) % tabs.length
        : e.key === "ArrowLeft"
          ? (at - 1 + tabs.length) % tabs.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? tabs.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next].value);
    ref.current?.querySelectorAll("button")[next]?.focus();
  };

  return (
    <div
      ref={ref}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="-mx-4 flex gap-6 overflow-x-auto border-b [scrollbar-width:none] border-[var(--color-border)] px-4 sm:mx-0 sm:px-0"
    >
      {tabs.map((t) => {
        const selected = t.value === value;
        return (
          <button
            key={t.value}
            type="button"
            role="tab"
            id={`tab-${t.value}`}
            aria-selected={selected}
            aria-controls={`panel-${t.value}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.value)}
            className={cn(
              // Focus is drawn inside: the row cuts off what is outside it.
              "flex h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 text-sm font-medium transition-colors focus-visible:outline-offset-[-3px] lg:h-10",
              selected
                ? "border-[var(--color-text-primary)] text-[var(--color-text-primary)]"
                : "border-transparent text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            )}
          >
            {t.label}
            {t.note && (
              <span
                role="img"
                aria-label={t.note}
                title={t.note}
                className="h-1.5 w-1.5 rounded-full bg-[var(--color-text-primary)]"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({
  value,
  current,
  children,
}: {
  value: string;
  current: string;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={`panel-${value}`}
      aria-labelledby={`tab-${value}`}
      hidden={value !== current}
    >
      {children}
    </div>
  );
}
