"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  Card,
  PageHeader,
  StatusBadge,
  buttonPrimary,
  buttonSecondary,
  inputClass,
} from "../../components/ui";
import { useAuth } from "@sentinelauth/react";
import {
  byNewest,
  money,
  shortDate,
  useWorkspace,
  type InvoiceStatus,
} from "../../lib/store";

const filters: Array<InvoiceStatus | "all"> = [
  "all",
  "draft",
  "sent",
  "overdue",
  "paid",
];

export default function InvoicesPage() {
  const { user } = useAuth();
  const { data, addInvoice, setInvoiceStatus } = useWorkspace(user?.id);
  const [filter, setFilter] = useState<InvoiceStatus | "all">("all");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    // Opened from "New invoice" on the overview page.
    if (new URLSearchParams(window.location.search).get("new")) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the URL once on mount
      setCreating(true);
      window.history.replaceState(null, "", "/dashboard/invoices");
    }
  }, []);

  if (!data) return null;
  const clientName = (id: string) =>
    data.clients.find((c) => c.id === id)?.name ?? "Unknown client";
  const rows = data.invoices
    .filter((i) => filter === "all" || i.status === filter)
    .sort(byNewest);

  return (
    <>
      <PageHeader
        title="Invoices"
        subtitle={`${data.invoices.length} invoices · ${money(data.invoices.reduce((t, i) => t + i.amount, 0))} billed`}
        action={
          <button className={buttonPrimary} onClick={() => setCreating(true)}>
            New invoice
          </button>
        }
      />

      {creating && (
        <NewInvoiceForm
          clients={data.clients}
          onCancel={() => setCreating(false)}
          onCreate={(inv) => {
            addInvoice(inv);
            setCreating(false);
            setFilter("all");
          }}
        />
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        {filters.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1 text-sm capitalize ${
              filter === f
                ? "bg-foreground text-white"
                : "border border-line bg-white text-stone-600 hover:border-stone-300"
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-5 py-3 font-medium">Invoice</th>
              <th className="px-5 py-3 font-medium">Client</th>
              <th className="px-5 py-3 font-medium">Due</th>
              <th className="px-5 py-3 text-right font-medium">Amount</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((i) => (
              <tr key={i.id} className="hover:bg-stone-50/60">
                <td className="px-5 py-3">
                  <p className="font-mono text-xs">{i.number}</p>
                  <p className="mt-0.5 text-muted">{i.description}</p>
                </td>
                <td className="px-5 py-3">{clientName(i.clientId)}</td>
                <td className="px-5 py-3 text-muted">{shortDate(i.dueOn)}</td>
                <td className="px-5 py-3 text-right font-medium tabular-nums">
                  {money(i.amount)}
                </td>
                <td className="px-5 py-3">
                  <StatusBadge status={i.status} />
                </td>
                <td className="px-5 py-3 text-right">
                  {i.status === "draft" && (
                    <button
                      className="text-brand hover:underline"
                      onClick={() => setInvoiceStatus(i.id, "sent")}
                    >
                      Send
                    </button>
                  )}
                  {(i.status === "sent" || i.status === "overdue") && (
                    <button
                      className="text-brand hover:underline"
                      onClick={() => setInvoiceStatus(i.id, "paid")}
                    >
                      Mark paid
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-muted">
                  No {filter} invoices.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function NewInvoiceForm({
  clients,
  onCreate,
  onCancel,
}: {
  clients: { id: string; name: string }[];
  onCreate: (inv: {
    clientId: string;
    description: string;
    amount: number;
    issuedOn: string;
    dueOn: string;
    status: InvoiceStatus;
  }) => void;
  onCancel: () => void;
}) {
  const [{ today, in30 }] = useState(() => {
    const d = new Date();
    const t = d.toISOString().slice(0, 10);
    d.setDate(d.getDate() + 30);
    return { today: t, in30: d.toISOString().slice(0, 10) };
  });

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    onCreate({
      clientId: String(f.get("clientId")),
      description: String(f.get("description")),
      amount: Number(f.get("amount")),
      issuedOn: today,
      dueOn: String(f.get("dueOn")),
      status: f.get("send") ? "sent" : "draft",
    });
  }

  return (
    <Card className="mb-6 p-5">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <h2 className="font-medium sm:col-span-2">New invoice</h2>
        <label className="text-sm">
          <span className="mb-1 block text-muted">Client</span>
          <select name="clientId" required className={inputClass}>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-muted">Amount (USD)</span>
          <input
            name="amount"
            type="number"
            min="1"
            step="1"
            required
            placeholder="2500"
            className={inputClass}
          />
        </label>
        <label className="text-sm sm:col-span-2">
          <span className="mb-1 block text-muted">Description</span>
          <input
            name="description"
            required
            placeholder="Design sprint — week 1"
            className={inputClass}
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-muted">Due date</span>
          <input
            name="dueOn"
            type="date"
            required
            defaultValue={in30}
            min={today}
            className={inputClass}
          />
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input
            name="send"
            type="checkbox"
            defaultChecked
            className="accent-[var(--brand)]"
          />
          Send to client now
        </label>
        <div className="flex gap-3 sm:col-span-2">
          <button type="submit" className={buttonPrimary}>
            Create invoice
          </button>
          <button type="button" className={buttonSecondary} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </Card>
  );
}
