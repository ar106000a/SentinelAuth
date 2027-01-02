"use client";

import { useState, useEffect, useCallback } from "react";
import { ChevronRight, Search, Users } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Dialog } from "@/components/ui/Dialog";
import { PageHeader } from "@/components/ui/PageHeader";
import { Pager } from "@/components/ui/Pager";
import { SearchInput } from "@/components/ui/SearchInput";
import {
  RowButton,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import Link from "next/link";
import {
  ListBody,
  ListEmpty,
  ListError,
  ListSkeleton,
} from "@/components/app/ListStates";
import { UserPanel } from "@/components/app/UserPanel";
import {
  fetchTenantUsers,
  deleteTenantUser,
  fetchTwoFactorStatus,
  resetUserTwoFactor,
  setUserBlocked,
  errorText,
  ApiError,
  type TenantUser,
  type PaginatedUsers,
} from "@/lib/api";
import { OwnerProofForm } from "@/components/two-factor/OwnerProofForm";
import { formatAgo, formatDay, formatExact } from "@/lib/format-time";
import { useToast } from "@/lib/toast";

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 350;

export function UsersTable() {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({ search: "", page: 1 });
  const [data, setData] = useState<PaginatedUsers | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TenantUser | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  /** The row whose panel is open. By ID, so the panel shows fresh data. */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [blockTarget, setBlockTarget] = useState<TenantUser | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);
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
    setDeleteError(null);
    try {
      await deleteTenantUser(deleteTarget.id);
      toast({ variant: "success", title: "User deleted" });
      setDeleteTarget(null);
      setSelectedId(null);
      // Deleting the last user on a page would leave it empty.
      if (users.length === 1 && query.page > 1) {
        setQuery((q) => ({ ...q, page: q.page - 1 }));
      } else {
        load(query.search, query.page);
      }
    } catch (err) {
      // In the dialog: it is still open, and covers a toast.
      setDeleteError(
        err instanceof ApiError
          ? err.message
          : "Couldn't delete the user. Check your connection and try again."
      );
    } finally {
      setDeleting(false);
    }
  };

  const openReset = async (user: TenantUser) => {
    setPanelError(null);
    try {
      const { mfaEnabled } = await fetchTwoFactorStatus();
      setResetTarget({ user, needsCode: mfaEnabled });
    } catch {
      setPanelError("Couldn't open this. Try again.");
    }
  };

  const block = async (user: TenantUser) => {
    setBlocking(true);
    setBlockError(null);
    try {
      await setUserBlocked(user.id, true);
      toast({ variant: "success", title: "User blocked" });
      setBlockTarget(null);
      await load(query.search, query.page);
    } catch (err) {
      setBlockError(errorText(err));
    } finally {
      setBlocking(false);
    }
  };

  const unblock = async (user: TenantUser) => {
    setPanelError(null);
    try {
      await setUserBlocked(user.id, false);
      toast({ variant: "success", title: "User unblocked" });
      await load(query.search, query.page);
    } catch (err) {
      setPanelError(errorText(err));
    }
  };

  const users = Array.isArray(data?.entries) ? data.entries : [];

  const selected = users.find((u) => u.id === selectedId) ?? null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Users"
        description="Everyone who has registered in your app."
      />

      <div className="space-y-3">
        <SearchInput
          placeholder="Search by email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search users by email"
          className="sm:max-w-80"
        />

        {loading && !data && <ListSkeleton rows={12} />}

        {!loading && error && (
          <ListError
            title="Couldn't load users"
            description={error}
            onRetry={() => void load(query.search, query.page)}
          />
        )}

        {!error &&
          data &&
          users.length === 0 &&
          (query.search ? (
            <ListEmpty
              icon={<Search />}
              title="No matching users"
              description="Try a different search."
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setSearch("")}
                >
                  Show all users
                </Button>
              }
            />
          ) : (
            <ListEmpty
              icon={<Users />}
              title="No users yet"
              description="Users will appear here once they register through your app."
              action={
                <Link
                  href="/app/api-keys"
                  className={buttonVariants({
                    variant: "secondary",
                    size: "sm",
                  })}
                >
                  Add sign-in to your app
                </Link>
              }
            />
          ))}

        {!error && data && users.length > 0 && (
          <ListBody loading={loading}>
            <Table stack>
              <TableHeader>
                <TableRow>
                  <TableHead>Email</TableHead>
                  <TableHead>Two-factor</TableHead>
                  <TableHead>Last sign-in</TableHead>
                  <TableHead>Joined</TableHead>
                  <TableHead className="w-10 px-0">
                    <span className="sr-only">Details</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((user) => (
                  <TableRow
                    key={user.id}
                    onOpen={() => {
                      setPanelError(null);
                      setSelectedId(user.id);
                    }}
                  >
                    <TableCell className="max-w-0 sm:w-1/2">
                      <span className="flex items-center gap-2">
                        <RowButton title={user.email}>{user.email}</RowButton>
                        {user.blocked && (
                          <Badge variant="danger">Blocked</Badge>
                        )}
                        {user.frozen && <Badge variant="danger">Frozen</Badge>}
                        {!user.isVerified && (
                          <Badge variant="warning">Unverified</Badge>
                        )}
                      </span>
                    </TableCell>
                    <TableCell
                      className={
                        user.mfaEnabled
                          ? "max-sm:hidden"
                          : "text-[var(--color-text-secondary)] max-sm:hidden"
                      }
                    >
                      {user.mfaEnabled ? "On" : "Off"}
                    </TableCell>
                    <TableCell
                      className="whitespace-nowrap text-[var(--color-text-secondary)]"
                      title={
                        user.lastLoginAt
                          ? formatExact(user.lastLoginAt)
                          : undefined
                      }
                    >
                      {formatAgo(user.lastLoginAt)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[var(--color-text-secondary)] max-sm:hidden">
                      {formatDay(user.createdAt)}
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
              shown={users.length}
              total={data.total}
              totalPages={data.totalPages}
              noun={["user", "users"]}
              loading={loading}
              onPage={(page) => setQuery((q) => ({ ...q, page }))}
            />
          </ListBody>
        )}
      </div>

      <UserPanel
        user={selected}
        error={panelError}
        onClose={() => setSelectedId(null)}
        onReset={(user) => void openReset(user)}
        onBlock={(user) => {
          if (user.blocked) {
            void unblock(user);
          } else {
            setBlockError(null);
            setBlockTarget(user);
          }
        }}
        onDelete={(user) => {
          setDeleteError(null);
          setDeleteTarget(user);
        }}
      />

      <Dialog
        open={!!blockTarget}
        onOpenChange={(open) => !open && setBlockTarget(null)}
        title="Block this user?"
        description={
          blockTarget
            ? `${blockTarget.email} is signed out everywhere and can't sign in until you unblock them. Their account and data stay. If your own server checks access tokens itself, one they already have works for up to 15 more minutes.`
            : undefined
        }
      >
        {blockError && (
          <p role="alert" className="text-caption text-[var(--color-danger)]">
            {blockError}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="ghost"
            onClick={() => setBlockTarget(null)}
            disabled={blocking}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => blockTarget && void block(blockTarget)}
            disabled={blocking}
          >
            {blocking ? "Blocking…" : "Block user"}
          </Button>
        </div>
      </Dialog>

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
        {deleteError && (
          <p role="alert" className="text-caption text-[var(--color-danger)]">
            {deleteError}
          </p>
        )}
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
