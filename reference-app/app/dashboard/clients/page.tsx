"use client";

import { useState, type FormEvent } from "react";
import {
  Card,
  PageHeader,
  buttonPrimary,
  buttonSecondary,
  inputClass,
} from "../../components/ui";
import { useAuth } from "@sentinelauth/react";
import { money, useWorkspace } from "../../lib/store";

export default function ClientsPage() {
  const { user } = useAuth();
  const { data, addClient } = useWorkspace(user?.id);
  const [adding, setAdding] = useState(false);
  if (!data) return null;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    addClient({
      name: String(f.get("name")),
      contact: String(f.get("contact")),
      email: String(f.get("email")),
    });
    setAdding(false);
  }

  return (
    <>
      <PageHeader
        title="Clients"
        subtitle="Everyone you bill, and what they've paid you."
        action={
          <button className={buttonPrimary} onClick={() => setAdding(true)}>
            Add client
          </button>
        }
      />

      {adding && (
        <Card className="mb-6 p-5">
          <form onSubmit={submit} className="grid gap-4 sm:grid-cols-3">
            <input
              name="name"
              required
              placeholder="Company name"
              className={inputClass}
            />
            <input
              name="contact"
              required
              placeholder="Contact person"
              className={inputClass}
            />
            <input
              name="email"
              type="email"
              required
              placeholder="billing@company.com"
              className={inputClass}
            />
            <div className="flex gap-3 sm:col-span-3">
              <button type="submit" className={buttonPrimary}>
                Save client
              </button>
              <button
                type="button"
                className={buttonSecondary}
                onClick={() => setAdding(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {data.clients.map((c) => {
          const theirs = data.invoices.filter((i) => i.clientId === c.id);
          const paid = theirs
            .filter((i) => i.status === "paid")
            .reduce((t, i) => t + i.amount, 0);
          const open = theirs
            .filter((i) => i.status === "sent" || i.status === "overdue")
            .reduce((t, i) => t + i.amount, 0);
          return (
            <Card key={c.id} className="p-5">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-stone-100 font-semibold text-stone-600">
                  {c.name[0]}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-medium">{c.name}</p>
                  <p className="truncate text-sm text-muted">
                    {c.contact} · {c.email}
                  </p>
                </div>
              </div>
              <div className="mt-5 grid grid-cols-3 gap-2 border-t border-line pt-4 text-sm">
                <Metric label="Invoices" value={String(theirs.length)} />
                <Metric label="Paid" value={money(paid)} />
                <Metric label="Open" value={money(open)} />
              </div>
            </Card>
          );
        })}
      </div>
    </>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 font-medium tabular-nums">{value}</p>
    </div>
  );
}
