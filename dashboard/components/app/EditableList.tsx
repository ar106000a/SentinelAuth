"use client";

import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

/** A field that adds to a list of addresses or IDs, and the list under it. */
export function EditableList({
  inputLabel,
  listLabel,
  placeholder,
  items,
  noteFor,
  error,
  disabled,
  onAdd,
  onRemove,
  children,
}: {
  inputLabel: string;
  listLabel: string;
  placeholder: string;
  items: string[];
  /** Something to say under an item, such as a warning. */
  noteFor?: (item: string) => ReactNode;
  error: string | null;
  disabled: boolean;
  /** Answers whether it was added: what was typed stays if it wasn't. */
  onAdd: (item: string) => boolean | Promise<boolean>;
  onRemove: (item: string) => void;
  /** Between the field and the list. */
  children?: ReactNode;
}) {
  const [typed, setTyped] = useState("");

  const add = async () => {
    const item = typed.trim();
    if (item && (await onAdd(item))) setTyped("");
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    void add();
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Input
            aria-label={inputLabel}
            placeholder={placeholder}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={disabled}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
        <Button
          variant="secondary"
          onClick={() => void add()}
          disabled={disabled || !typed.trim()}
        >
          Add
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-caption text-[var(--color-danger)]">
          {error}
        </p>
      )}
      {children}

      {items.length > 0 && (
        <ul aria-label={listLabel}>
          {items.map((item) => (
            <li
              key={item}
              className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] py-0.5 first:border-t-0"
            >
              <span className="min-w-0 py-2">
                <span className="block break-all font-mono text-[0.8125rem] leading-5">
                  {item}
                </span>
                {noteFor?.(item)}
              </span>
              <button
                type="button"
                onClick={() => onRemove(item)}
                disabled={disabled}
                aria-label={`Remove ${item}`}
                title="Remove"
                className="shrink-0 rounded-[var(--radius-sm)] p-2.5 text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-danger)]/10 hover:text-[var(--color-danger)] disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
