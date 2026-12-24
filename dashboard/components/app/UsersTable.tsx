"use client";

import { useState, useEffect, useCallback } from "react";
import { Search, ShieldOff, Trash2, AlertTriangle } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Dialog } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import {
  fetchTenantUsers,
  deleteTenantUser,
  fetchTwoFactorStatus,
  resetUserTwoFactor,
  ApiError,
  type TenantUser,
  type PaginatedUsers,
} from "@/lib/api";
import { OwnerProofForm } from "@/components/two-factor/OwnerProofForm";
import { useToast } from "@/lib/toast";
import { cn } from "@/lib/cn";

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 350;

function formatDate(value: string | null): string {
  if (!value) return "Never";
  return new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function UsersTable() {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({ search: "", page: 1 });
  const [data, setData] = useState<PaginatedUsers | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TenantUser | null>(null);
  const [deleting, setDeleting] = useState(false);
  /** The user to reset, and whether you need your own app code for it. */
  const [resetTarget, setResetTarget] = useState<{
    user: TenantUser;
    needsCode: boolean;
  } | null>(null);

  const load = useCallback(async (searchValue: string, pageValue: number) => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchTenantUsers({
        search: searchValue || undefined,
        page: pageValue,
        limit: PAGE_SIZE,
      });
      setData(result);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't load users. Check your connection and try again."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // Debounced search — goes back to page 1 on every new query.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery((q) => (q.search === search ? q : { search, page: 1 }));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    load(query.search, query.page);
  }, [query, load]);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteTenantUser(deleteTarget.id);
      toast({ variant: "success", title: "User deleted" });
      setDeleteTarget(null);
      // Deleting the last user on a page would leave it empty.
      if (users.length === 1 && query.page > 1) {
        setQuery((q) => ({ ...q, page: q.page - 1 }));
      } else {
        load(query.search, query.page);
      }
    } catch (err) {
      toast({
        variant: "danger",
        title: "Couldn't delete user",
        description:
          err instanceof ApiError
            ? err.message
            : "Check your connection and try again.",
      });
    } finally {
      setDeleting(false);
    }
  };

  const openReset = async (user: TenantUser) => {
    try {
      const { mfaEnabled } = await fetchTwoFactorStatus();
      setResetTarget({ user, needsCode: mfaEnabled });
    } catch {
      toast({ variant: "danger", title: "Couldn't open this. Try again." });
    }
  };

  const users = Array.isArray(data?.entries) ? data.entries : [];

  return (
    <div className="space-y-4">
      <Input
        placeholder="Search by email"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        aria-label="Search users by email"
        type="search"
        className="max-w-md"
      />

      {loading && !data && (
        <Card className="space-y-3 p-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </Card>
      )}

      {!loading && error && (
        <Card>
          <EmptyState
            icon={<AlertTriangle />}
            title="Couldn't load users"
            description={error}
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => load(query.search, query.page)}
              >
                Try again
              </Button>
            }
          />
        </Card>
      )}

      {!error && data && users.length === 0 && (
        <Card>
          <EmptyState
            icon={<Search />}
            title={query.search ? "No matching users" : "No users yet"}
            description={
              query.search
                ? "Try a different search."
                : "Users will appear here once they register through your app."
            }
          />
        </Card>
      )}

      {!error && data && users.length > 0 && (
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
                <TableHead>Email</TableHead>
                <TableHead>Verified</TableHead>
                <TableHead>MFA</TableHead>
                <TableHead>Last login</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell>
                    {user.email}
                    {user.frozen && (
                      <Badge variant="danger" className="ml-2">
                        Frozen
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>{user.isVerified ? "Yes" : "No"}</TableCell>
                  <TableCell>{user.mfaEnabled ? "Yes" : "No"}</TableCell>
                  <TableCell className="text-data whitespace-nowrap text-xs">
                    {formatDate(user.lastLoginAt)}
                  </TableCell>
                  <TableCell className="text-data whitespace-nowrap text-xs">
                    {formatDate(user.createdAt)}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {(user.mfaEnabled || user.frozen) && (
                      <button
                        type="button"
                        onClick={() => void openReset(user)}
                        aria-label={`${user.frozen ? "Unfreeze" : "Reset two-factor for"} ${user.email}`}
                        title={user.frozen ? "Unfreeze" : "Reset two-factor"}
                        className="rounded-[var(--radius-sm)] p-2 text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
                      >
                        <ShieldOff className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(user)}
                      aria-label={`Delete ${user.email}`}
                      className="rounded-[var(--radius-sm)] p-2 text-[var(--color-text-secondary)] hover:bg-[var(--color-danger)]/10 hover:text-[var(--color-danger)]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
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
              {data.total} user{data.total === 1 ? "" : "s"}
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
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete this user?"
        description={
          deleteTarget
            ? `This permanently deletes ${deleteTarget.email}. Their active sessions and pending OTP codes are revoked, their past login history is anonymized (kept for audit purposes but no longer linked to them), and their account is removed. This can't be undone.`
            : undefined
        }
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="ghost"
            onClick={() => setDeleteTarget(null)}
            disabled={deleting}
          >
            Cancel
          </Button>
          <Button variant="danger" onClick={handleDelete} disabled={deleting}>
            {deleting ? "Deleting…" : "Delete user"}
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={!!resetTarget}
        onOpenChange={(open) => !open && setResetTarget(null)}
        title={
          resetTarget?.user.frozen
            ? "Give this account back?"
            : "Reset two-factor for this user?"
        }
        description={
          resetTarget
            ? resetTarget.user.frozen
              ? `Someone with access to ${resetTarget.user.email}'s mailbox reported a change that wasn't theirs. First make sure you're talking to the real owner. This removes their two-factor, recovery codes and password, and they choose a new password by email.`
              : `First make sure that it's really ${resetTarget.user.email} who asked. This turns their two-factor off, removes their recovery codes and signs them out everywhere. Their password stays.`
            : undefined
        }
      >
        {resetTarget && (
          <OwnerProofForm
            needsCode={resetTarget.needsCode}
            submitLabel={
              resetTarget.user.frozen ? "Unfreeze account" : "Reset two-factor"
            }
            variant="danger"
            onCancel={() => setResetTarget(null)}
            onSubmit={async (proof) => {
              const { wasFrozen } = await resetUserTwoFactor(
                resetTarget.user.id,
                proof
              );
              toast({
                variant: "success",
                title: wasFrozen ? "Account unfrozen" : "Two-factor reset",
                description: "We emailed the user what to do next.",
              });
              setResetTarget(null);
              await load(query.search, query.page);
            }}
          />
        )}
      </Dialog>
    </div>
  );
}
