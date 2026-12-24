"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CirclePause,
  CirclePlay,
  Download,
  Search,
  Trash2,
  Undo2,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/Table";
import {
  changeAccount,
  errorText,
  exportAccountUsers,
  fetchAccounts,
  type AccountChange,
  type AccountState,
  type CustomerAccount,
  type PaginatedAccounts,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { useToast } from "@/lib/toast";

const SEARCH_DEBOUNCE_MS = 350;

const formatDate = (value: string | null): string =>
  value
    ? new Date(value).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "Never";

const PLAN_NAMES = { free: "Free", pro: "Pro", custom: "Custom" };

type Action = AccountChange | "export";

const ACTIONS: Record<
  Action,
  {
    label: string;
    icon: typeof Download;
    danger?: boolean;
    done: string;
    explain: (a: CustomerAccount) => string;
  }
> = {
  export: {
    label: "Export users",
    icon: Download,
    done: "Users exported",
    explain: (a) =>
      `Downloads a file with ${a.name}'s ${a.userCount} user${a.userCount === 1 ? "" : "s"}, without passwords. It holds personal data: send it only to ${a.adminEmail}, and delete it afterwards.`,
  },
  suspend: {
    label: "Suspend",
    icon: CirclePause,
    danger: true,
    done: "Account suspended",
    explain: (a) =>
      `Nobody can sign in to ${a.name} or its dashboard until you undo this. People who are signed in are out within 15 minutes. Nothing is deleted.${a.paysWithPaddle ? " They keep paying for Pro in Paddle." : ""} The Terms promise a warning first, unless the risk is serious.`,
  },
  resume: {
    label: "Undo suspension",
    icon: CirclePlay,
    done: "Account works again",
    explain: (a) => `People can sign in to ${a.name} and its dashboard again.`,
  },
  close: {
    label: "Close account",
    icon: Trash2,
    danger: true,
    done: "Account closed",
    explain: (a) =>
      `${a.name} stops working at once. In 14 days the account and its ${a.userCount} user${a.userCount === 1 ? "" : "s"} are deleted for good; until then you can undo it. Export the users first if ${a.adminEmail} wants them.`,
  },
  reopen: {
    label: "Undo closing",
    icon: Undo2,
    done: "Account opened again",
    explain: (a) =>
      a.suspendedAt
        ? `${a.name} won't be deleted. It stays suspended.`
        : `${a.name} works again and won't be deleted.`,
  },
};

function actionsFor(a: CustomerAccount): Action[] {
  if (a.isOwner) return ["export"];
  if (a.closedAt) return ["export", "reopen"];
  return ["export", a.suspendedAt ? "resume" : "suspend", "close"];
}

function StateBadge({ account: a }: { account: CustomerAccount }) {
  if (a.closedAt)
    return (
      <Badge variant="danger">
        Closed, will be deleted {formatDate(a.deletesAt)}
      </Badge>
    );
  if (a.suspendedAt) return <Badge variant="danger">Suspended</Badge>;
  if (!a.isVerified) return <Badge>Email not confirmed</Badge>;
  return <Badge variant="success">{a.isOwner ? "You" : "Active"}</Badge>;
}

/** Hands `data` to the browser as a file to save. */
function download(data: unknown, name: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export function AccountsTable() {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState<{
    search: string;
    status: AccountState | "";
    page: number;
  }>({ search: "", status: "", page: 1 });
  const [data, setData] = useState<PaginatedAccounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<{
    account: CustomerAccount;
    action: Action;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchAccounts(query));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [query]);
  useEffect(() => void load(), [load]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery((q) => (q.search === search ? q : { ...q, search, page: 1 }));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const run = async (code: string) => {
    const { account, action } = target!;
    if (action === "export") {
      const file = await exportAccountUsers(account.id, code);
      const name = account.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      download(file, `${name}-users-${file.exportedAt.slice(0, 10)}.json`);
    } else {
      await changeAccount(account.id, action, code);
    }
    toast({ variant: "success", title: ACTIONS[action].done });
    setTarget(null);
    if (action !== "export") await load();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <div className="min-w-60 flex-1 sm:max-w-md">
          <Input
            type="search"
            placeholder="Search by app or email"
            aria-label="Search customers by app or email"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Show"
          value={query.status}
          onChange={(e) =>
            setQuery((q) => ({
              ...q,
              status: e.target.value as AccountState | "",
              page: 1,
            }))
          }
          className="h-10 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] px-3 text-sm text-[var(--color-text-primary)]"
        >
          <option value="">All</option>
          <option value="active">Active</option>
          <option value="unverified">Email not confirmed</option>
          <option value="suspended">Suspended</option>
          <option value="closed">Closed</option>
        </select>
      </div>

      {error ? (
        <Card>
          <EmptyState
            icon={<AlertTriangle />}
            title="Couldn't load customers"
            description={error}
            action={
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                Try again
              </Button>
            }
          />
        </Card>
      ) : !data ? (
        <Skeleton className="h-60 w-full" />
      ) : data.entries.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Search />}
            title="No customers found"
            description="Try a different search or show all."
          />
        </Card>
      ) : (
        <div
          aria-busy={loading}
          className={cn(
            "space-y-4 transition-opacity",
            loading && "opacity-50"
          )}
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>App</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Users</TableHead>
                <TableHead>Last sign-in</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.entries.map((account) => (
                <TableRow key={account.id}>
                  <TableCell>
                    {account.name}
                    <span className="text-caption block">
                      {account.adminEmail}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <StateBadge account={account} />
                  </TableCell>
                  <TableCell>{PLAN_NAMES[account.plan]}</TableCell>
                  <TableCell className="text-data">
                    {account.userCount}
                  </TableCell>
                  <TableCell className="text-data whitespace-nowrap text-xs">
                    {formatDate(account.lastSignInAt)}
                  </TableCell>
                  <TableCell className="text-data whitespace-nowrap text-xs">
                    {formatDate(account.createdAt)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    {actionsFor(account).map((action) => {
                      const { label, icon: Icon, danger } = ACTIONS[action];
                      return (
                        <button
                          key={action}
                          type="button"
                          title={label}
                          aria-label={`${label}: ${account.name}`}
                          onClick={() => setTarget({ account, action })}
                          className={cn(
                            "rounded-[var(--radius-sm)] p-2 text-[var(--color-text-secondary)]",
                            danger
                              ? "hover:bg-[var(--color-danger)]/10 hover:text-[var(--color-danger)]"
                              : "hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
                          )}
                        >
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex items-center justify-between">
            <p className="text-caption">
              {data.totalPages > 1
                ? `Page ${data.page} of ${data.totalPages} · `
                : ""}
              {data.total} customer{data.total === 1 ? "" : "s"}
            </p>
            {data.totalPages > 1 && (
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={loading || query.page <= 1}
                  onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}
                >
                  Previous
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={loading || query.page >= data.totalPages}
                  onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <Dialog
        open={target !== null}
        onOpenChange={(open) => !open && setTarget(null)}
        title={
          target
            ? `${ACTIONS[target.action].label}: ${target.account.name}`
            : ""
        }
        description={
          target ? ACTIONS[target.action].explain(target.account) : ""
        }
      >
        {target && (
          <CodeForm
            submitLabel={ACTIONS[target.action].label}
            danger={ACTIONS[target.action].danger}
            onSubmit={run}
            onCancel={() => setTarget(null)}
          />
        )}
      </Dialog>
    </div>
  );
}

/** A fresh code for every change, so an open dashboard isn't enough. */
function CodeForm({
  submitLabel,
  danger = false,
  onSubmit,
  onCancel,
}: {
  submitLabel: string;
  danger?: boolean;
  onSubmit: (code: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(code);
    } catch (err) {
      setCode("");
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      <Input
        label="Code from your authenticator app"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        title="6 digits"
        required
        autoFocus
        disabled={busy}
        value={code}
        error={error}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant={danger ? "danger" : "primary"}
          disabled={busy}
        >
          {busy ? "Checking…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
