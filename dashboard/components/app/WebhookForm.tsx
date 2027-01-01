"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import type { Webhook } from "@/lib/api";
import { WEBHOOK_EVENTS } from "@/lib/webhooks";

export function WebhookForm({
  eventTypes,
  initial,
  onCancel,
  onSave,
}: {
  eventTypes: string[];
  initial: Webhook | null;
  onCancel: () => void;
  /** Resolves to what went wrong, or null. */
  onSave: (input: Pick<Webhook, "url" | "events">) => Promise<string | null>;
}) {
  const [url, setUrl] = useState(initial?.url ?? "");
  const [events, setEvents] = useState(initial?.events ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (type: string) =>
    setEvents(
      events.includes(type)
        ? events.filter((e) => e !== type)
        : [...events, type]
    );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (events.length === 0) return setError("Choose at least one event.");
    setBusy(true);
    setError(await onSave({ url, events }));
    setBusy(false);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Input
        label="Address on your server"
        type="url"
        required
        placeholder="https://api.yourapp.com/webhooks/sentinel"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <fieldset>
        <legend className="text-caption mb-1.5">Events to send</legend>
        <ul className="space-y-2">
          {eventTypes.map((type) => (
            <li key={type}>
              <label className="flex items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={events.includes(type)}
                  onChange={() => toggle(type)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-text-primary)]"
                />
                <span className="min-w-0">
                  <code className="block font-mono text-[0.8125rem] leading-5">
                    {type}
                  </code>
                  <span className="text-caption block">
                    {WEBHOOK_EVENTS[type]}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {error && (
        <p role="alert" className="text-caption text-[var(--color-danger)]">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {initial ? "Save" : "Add webhook"}
        </Button>
      </div>
    </form>
  );
}
