"use client";

import { useCallback, useEffect, useState } from "react";

/*
 * Ledgerline's own business data. In a real deployment this lives in your
 * database behind an API that verifies the SentinelAuth access token; for
 * the demo it is kept per user in localStorage so the app works with only
 * the SentinelAuth API running.
 */

export type InvoiceStatus = "draft" | "sent" | "paid" | "overdue";

export interface Client {
  id: string;
  name: string;
  contact: string;
  email: string;
}

export interface Invoice {
  id: string;
  number: string;
  clientId: string;
  description: string;
  amount: number;
  issuedOn: string; // YYYY-MM-DD
  dueOn: string;
  status: InvoiceStatus;
}

export interface Workspace {
  clients: Client[];
  invoices: Invoice[];
}

function isoDaysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function seed(): Workspace {
  const clients: Client[] = [
    {
      id: "c1",
      name: "Harbor & Pine Studio",
      contact: "Maya Okafor",
      email: "maya@harborpine.example",
    },
    {
      id: "c2",
      name: "Kestrel Logistics",
      contact: "Tomás Rivera",
      email: "ap@kestrel.example",
    },
    {
      id: "c3",
      name: "Bluefin Coffee Co.",
      contact: "Priya Raman",
      email: "priya@bluefin.example",
    },
    {
      id: "c4",
      name: "Northgate Clinic",
      contact: "Sam Lindqvist",
      email: "billing@northgate.example",
    },
  ];
  const invoices: Invoice[] = [
    {
      id: "i1",
      number: "INV-1041",
      clientId: "c1",
      description: "Brand refresh — phase 2",
      amount: 4800,
      issuedOn: isoDaysFromNow(-41),
      dueOn: isoDaysFromNow(-11),
      status: "paid",
    },
    {
      id: "i2",
      number: "INV-1042",
      clientId: "c2",
      description: "Route-planning dashboard",
      amount: 7250,
      issuedOn: isoDaysFromNow(-33),
      dueOn: isoDaysFromNow(-3),
      status: "overdue",
    },
    {
      id: "i3",
      number: "INV-1043",
      clientId: "c3",
      description: "Packaging illustrations",
      amount: 1900,
      issuedOn: isoDaysFromNow(-20),
      dueOn: isoDaysFromNow(10),
      status: "sent",
    },
    {
      id: "i4",
      number: "INV-1044",
      clientId: "c4",
      description: "Patient portal UX audit",
      amount: 3600,
      issuedOn: isoDaysFromNow(-12),
      dueOn: isoDaysFromNow(18),
      status: "sent",
    },
    {
      id: "i5",
      number: "INV-1045",
      clientId: "c1",
      description: "Website copy retainer — month 3",
      amount: 1500,
      issuedOn: isoDaysFromNow(-6),
      dueOn: isoDaysFromNow(24),
      status: "paid",
    },
    {
      id: "i6",
      number: "INV-1046",
      clientId: "c2",
      description: "Driver app onboarding flows",
      amount: 5400,
      issuedOn: isoDaysFromNow(-1),
      dueOn: isoDaysFromNow(29),
      status: "draft",
    },
  ];
  return { clients, invoices };
}

const key = (userId: string) => `ledgerline_workspace_${userId}`;

export function useWorkspace(userId: string | undefined) {
  const [data, setData] = useState<Workspace | null>(null);

  useEffect(() => {
    if (!userId) return;
    const raw = localStorage.getItem(key(userId));
    let next: Workspace;
    try {
      next = raw ? (JSON.parse(raw) as Workspace) : seed();
    } catch {
      next = seed();
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrating from localStorage
    setData(next);
  }, [userId]);

  const update = useCallback(
    (fn: (w: Workspace) => Workspace) => {
      setData((prev) => {
        if (!prev || !userId) return prev;
        const next = fn(prev);
        localStorage.setItem(key(userId), JSON.stringify(next));
        return next;
      });
    },
    [userId]
  );

  const addInvoice = useCallback(
    (inv: Omit<Invoice, "id" | "number">) =>
      update((w) => {
        const last = w.invoices.reduce(
          (max, i) => Math.max(max, Number(i.number.replace(/\D/g, "")) || 0),
          1040
        );
        return {
          ...w,
          invoices: [
            { ...inv, id: crypto.randomUUID(), number: `INV-${last + 1}` },
            ...w.invoices,
          ],
        };
      }),
    [update]
  );

  const setInvoiceStatus = useCallback(
    (id: string, status: InvoiceStatus) =>
      update((w) => ({
        ...w,
        invoices: w.invoices.map((i) => (i.id === id ? { ...i, status } : i)),
      })),
    [update]
  );

  const addClient = useCallback(
    (c: Omit<Client, "id">) =>
      update((w) => ({
        ...w,
        clients: [...w.clients, { ...c, id: crypto.randomUUID() }],
      })),
    [update]
  );

  const reset = useCallback(() => update(() => seed()), [update]);

  return { data, addInvoice, setInvoiceStatus, addClient, reset };
}

/** Newest first: by issue date, then by invoice number. */
export function byNewest<T extends { issuedOn: string; number: string }>(
  a: T,
  b: T
): number {
  return (
    b.issuedOn.localeCompare(a.issuedOn) || b.number.localeCompare(a.number)
  );
}

export const money = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(n);

export const shortDate = (iso: string) =>
  new Date(iso + "T00:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
