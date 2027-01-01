"use client";

import { type KeyboardEvent, useRef } from "react";
import { cn } from "@/lib/cn";

/** A choice between a few short values. Arrow keys move it, like any radio. */
export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[
      e.key
    ];
    if (!step) return;
    e.preventDefault();
    const at = options.findIndex((o) => o.value === value);
    const next = (at + step + options.length) % options.length;
    onChange(options[next].value);
    ref.current?.querySelectorAll("button")[next]?.focus();
  };

  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="inline-flex rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] p-0.5 max-sm:w-full"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-9 flex-1 whitespace-nowrap rounded-[calc(var(--radius-sm)-2px)] px-3 text-[0.8125rem] transition-colors lg:h-7",
            o.value === value
              ? "bg-[var(--color-surface-raised)] font-medium text-[var(--color-text-primary)]"
              : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
