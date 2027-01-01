"use client";

import { type ReactNode, useEffect, useId, useRef } from "react";
import { X } from "lucide-react";

/**
 * Details of a list's row, from the right edge. A native <dialog>, like
 * Dialog, which can open on top of it. The caller keeps the last row while it
 * closes, or passes nothing: the panel is gone at once either way.
 */
export function SidePanel({
  open,
  onOpenChange,
  title,
  description,
  footer,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  /** Actions, always in view. */
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // The title, not "Close", so a screen reader starts with what this is.
      heading.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={() => onOpenChange(false)}
      // The dialog itself is only hit on its backdrop.
      onClick={(e) => e.target === ref.current && onOpenChange(false)}
      aria-labelledby={id}
      className="my-0 ml-auto mr-0 h-dvh max-h-none w-full max-w-[27.5rem] border-l border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text-primary)] shadow-2xl backdrop:bg-black/50 open:animate-panel-in max-sm:max-w-none max-sm:border-l-0"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--color-border)] px-5 py-4">
          <div className="min-w-0">
            <h2
              ref={heading}
              id={id}
              tabIndex={-1}
              className="text-heading break-words"
              // It has focus for screen readers; it is not a control.
              style={{ outline: "none" }}
            >
              {title}
            </h2>
            {description && (
              <div className="text-caption mt-0.5 break-words">
                {description}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close panel"
            className="-mr-2 -mt-1 shrink-0 rounded-[var(--radius-sm)] p-2 text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {children}
        </div>
        {footer && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] px-5 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </dialog>
  );
}

/** A label and its value, for a side panel. Put them in a <dl>. */
export function Detail({
  label,
  mono = false,
  children,
}: {
  label: string;
  /** For IDs and addresses. */
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[9rem_minmax(0,1fr)] items-baseline gap-3 py-1">
      <dt className="text-body text-[var(--color-text-secondary)]">{label}</dt>
      <dd
        className={
          mono
            ? "font-mono text-[0.8125rem] leading-5 [overflow-wrap:anywhere]"
            : "text-body [overflow-wrap:anywhere]"
        }
      >
        {children}
      </dd>
    </div>
  );
}
