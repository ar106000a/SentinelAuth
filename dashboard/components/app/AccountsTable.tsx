"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ChevronRight, Search } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Pager } from "@/components/ui/Pager";
import { SearchInput } from "@/components/ui/SearchInput";
import { Select } from "@/components/ui/Select";
import { Detail, SidePanel } from "@/components/ui/SidePanel";
import {
  RowButton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/Table";
import {
  ListBody,
  ListEmpty,
  ListError,
  ListSkeleton,
} from "@/components/app/ListStates";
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
import { formatAgo, formatDateTime, formatDay } from "@/lib/format-time";
import { useToast } from "@/lib/toast";

const SEARCH_DEBOUNCE_MS = 350;
/** The API's page size. */
const PAGE_SIZE = 20;

const n = (value: number) => value.toLocaleString("en-US");

const PLAN_NAMES = { free: "Free", pro: "Pro", custom: "Custom" };

type Action = AccountChange | "export";

const ACTIONS: Record<
  Action,
  {
    label: string;
    danger?: boolean;
    done: string;
    explain: (a: CustomerAccount) => string;
  }
> = {
  export: {
    label: "Export users",
    done: "Users exported",
    explain: (a) =>
      `Downloads a file with ${a.name}'s ${a.userCount} user${a.userCount === 1 ? "" : "s"}, without passwords. It holds personal data: send it only to ${a.adminEmail}, and delete it afterwards.`,
  },
  suspend: {
    label: "Suspend",
    danger: true,
    done: "Account suspended",
    explain: (a) =>
      `Nobody can sign in to ${a.name} or its dashboard until you undo this. People who are signed in are out within 15 minutes. Nothing is deleted.${a.paysWithPaddle ? " They keep paying for Pro in Paddle." : ""} The Terms promise a warning first, unless the risk is serious.`,
  },
  resume: {
    label: "Undo suspension",
    done: "Account works again",
    explain: (a) => `People can sign in to ${a.name} and its dashboard again.`,
  },
  close: {
    label: "Close account",
    danger: true,
    done: "Account closed",
    explain: (a) =>
      `${a.name} stops working at once. In 14 days the account and its ${a.userCount} user${a.userCount === 1 ? "" : "s"} are deleted for good; until then you can undo it. Export the users first if ${a.adminEmail} wants them.`,
  },
  reopen: {
    label: "Undo closing",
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
        Closed, will be deleted {a.deletesAt && formatDay(a.deletesAt)}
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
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

  // From the list, so the panel shows what an action just changed.
  const selected = data?.entries.find((a) => a.id === selectedId) ?? null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <SearchInput
          placeholder="Search by app or email"
          aria-label="Search customers by app or email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="basis-full sm:max-w-80 sm:flex-1 sm:basis-60"
        />
        <Select
          aria-label="Show"
          value={query.status}
          onChange={(e) =>
            setQuery((q) => ({
              ...q,
              status: e.target.value as AccountState | "",
              page: 1,
            }))
          }
          className="max-sm:basis-full sm:w-52"
        >
          <option value="">All</option>
          <option value="active">Active</option>
          <option value="unverified">Email not confirmed</option>
          <option value="suspended">Suspended</option>
          <option value="closed">Closed</option>
        </Select>
      </div>

      {error ? (
        <ListError
          title="Couldn't load customers"
          description={error}
          onRetry={() => void load()}
        />
      ) : !data ? (
        <ListSkeleton />
      ) : data.entries.length === 0 ? (
        <ListEmpty
          icon={<Search />}
          title="No customers found"
          description="Try a different search or show all."
        />
      ) : (
        <ListBody loading={loading}>
          <Table stack>
            <TableHeader>
              <TableRow>
                <TableHead>App</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead className="text-right">Users</TableHead>
                <TableHead>Last sign-in</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead className="w-10 px-0">
                  <span className="sr-only">Details</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.entries.map((account) => (
                <TableRow
                  key={account.id}
                  onOpen={() => setSelectedId(account.id)}
                >
                  <TableCell className="max-w-56">
                    <RowButton title={account.name}>{account.name}</RowButton>
                  </TableCell>
                  <TableCell className="whitespace-nowrap max-sm:text-right">
                    <StateBadge account={account} />
                  </TableCell>
                  <TableCell className="max-w-64 truncate text-[var(--color-text-secondary)]">
                    {account.adminEmail}
                  </TableCell>
                  <TableCell className="max-sm:hidden">
                    {PLAN_NAMES[account.plan]}
                  </TableCell>
                  <TableCell className="text-right max-sm:hidden">
                    {n(account.userCount)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap max-sm:text-right text-[var(--color-text-secondary)]">
                    {formatAgo(account.lastSignInAt)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-[var(--color-text-secondary)] max-sm:hidden">
                    {formatDay(account.createdAt)}
                  </TableCell>
                  <TableCell className="px-0 max-sm:hidden">
                    <ChevronRight
                      className="h-4 w-4 text-[var(--color-text-secondary)]"
                      aria-hidden="true"
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager
            page={data.page}
            pageSize={PAGE_SIZE}
            shown={data.entries.length}
            total={data.total}
            totalPages={data.totalPages}
            noun={["customer", "customers"]}
            loading={loading}
            onPage={(page) => setQuery((q) => ({ ...q, page }))}
          />
        </ListBody>
      )}

      <SidePanel
        open={selected !== null}
        onOpenChange={(open) => !open && setSelectedId(null)}
        title={selected?.name ?? ""}
        description={selected?.adminEmail}
        footer={
          selected && (
            <div className="flex flex-wrap gap-2">
              {actionsFor(selected).map((action) => (
                <Button
                  key={action}
                  variant={action === "close" ? "danger" : "secondary"}
                  onClick={() => setTarget({ account: selected, action })}
                >
                  {ACTIONS[action].label}
                </Button>
              ))}
            </div>
          )
        }
      >
        {selected && (
          <dl>
            <Detail label="State">
              <StateBadge account={selected} />
            </Detail>
            {selected.suspendedAt && (
              <Detail label="Suspended">
                {formatDateTime(selected.suspendedAt)}
              </Detail>
            )}
            <Detail label="Plan">
              {PLAN_NAMES[selected.plan]}
              {selected.paysWithPaddle && ", paid with Paddle"}
            </Detail>
            <Detail label="Users">{n(selected.userCount)}</Detail>
            <Detail label="Two-factor">
              {selected.mfaEnabled ? "On" : "Off"}
            </Detail>
            <Detail label="Last sign-in">
              {selected.lastSignInAt
                ? `${formatDateTime(selected.lastSignInAt)} (${formatAgo(selected.lastSignInAt)})`
                : "Never"}
            </Detail>
            <Detail label="Joined">{formatDay(selected.createdAt)}</Detail>
            <Detail label="Tenant ID" mono>
              {selected.id}
            </Detail>
          </dl>
        )}
      </SidePanel>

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
