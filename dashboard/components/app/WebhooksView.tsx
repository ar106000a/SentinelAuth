"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, Webhook as WebhookIcon } from "lucide-react";
import {
  ListEmpty,
  ListError,
  ListSkeleton,
} from "@/components/app/ListStates";
import { WebhookForm } from "@/components/app/WebhookForm";
import { WebhookPanel } from "@/components/app/WebhookPanel";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { PageHeader } from "@/components/ui/PageHeader";
import { SecretReveal } from "@/components/ui/SecretReveal";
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
  addWebhook,
  ApiError,
  changeWebhook,
  deleteWebhook,
  fetchWebhooks,
  type Webhook,
} from "@/lib/api";
import { formatDay } from "@/lib/format-time";
import { useToast } from "@/lib/toast";
import { DOCS_URL } from "@/lib/env";

const errorText = (err: unknown) =>
  err instanceof ApiError ? err.message : "Something went wrong. Try again.";

const State = ({ webhook }: { webhook: Webhook }) =>
  webhook.enabled ? (
    <Badge variant="success">On</Badge>
  ) : webhook.turnedOffAt ? (
    <Badge variant="danger">Stopped working</Badge>
  ) : (
    <Badge>Off</Badge>
  );

export function WebhooksView() {
  const { toast } = useToast();
  const [data, setData] = useState<{
    endpoints: Webhook[];
    eventTypes: string[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"add" | "edit" | "delete" | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      fetchWebhooks()
        .then((list) => {
          setData(list);
          setError(null);
        })
        .catch((err) => setError(errorText(err))),
    []
  );
  useEffect(() => void load(), [load]);

  const selected = data?.endpoints.find(({ id }) => id === openId) ?? null;

  /** Resolves to what went wrong, for the form to show. */
  const save = async (input: Pick<Webhook, "url" | "events">) => {
    try {
      if (dialog === "add") setSecret((await addWebhook(input)).secret);
      else {
        await changeWebhook(selected!.id, input);
        toast({ variant: "success", title: "Webhook saved" });
      }
      setDialog(null);
      await load();
      return null;
    } catch (err) {
      return errorText(err);
    }
  };

  const act = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      await load();
      setDialog(null);
      toast({ variant: "success", title: done });
    } catch (err) {
      toast({ variant: "danger", title: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Webhooks"
        description="We tell your server when something happens to your users, such as a sign-up or a risky sign-in."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              href={`${DOCS_URL}/guides/webhooks/`}
              className={buttonVariants({ variant: "secondary" })}
            >
              Read the guide
            </Link>
            {data && data.endpoints.length > 0 && (
              <Button onClick={() => setDialog("add")}>Add webhook</Button>
            )}
          </div>
        }
      />

      {!data && !error && <ListSkeleton rows={3} />}
      {error && (
        <ListError
          title="Couldn't load your webhooks"
          description={error}
          onRetry={() => void load()}
        />
      )}
      {!error && data?.endpoints.length === 0 && (
        <ListEmpty
          icon={<WebhookIcon />}
          title="No webhooks yet"
          description="Add an address on your server, and choose the events it should get."
          action={<Button onClick={() => setDialog("add")}>Add webhook</Button>}
        />
      )}
      {!error && data && data.endpoints.length > 0 && (
        <Table stack>
          <TableHeader>
            <TableRow>
              <TableHead>Address</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Events</TableHead>
              <TableHead>Added</TableHead>
              <TableHead className="w-10 px-0">
                <span className="sr-only">Details</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.endpoints.map((webhook) => (
              <TableRow key={webhook.id} onOpen={() => setOpenId(webhook.id)}>
                <TableCell className="max-w-80">
                  <RowButton
                    className="font-mono text-[0.8125rem]"
                    title={webhook.url}
                  >
                    {webhook.url.replace("https://", "")}
                  </RowButton>
                </TableCell>
                <TableCell className="whitespace-nowrap max-sm:text-right">
                  <State webhook={webhook} />
                </TableCell>
                <TableCell className="whitespace-nowrap max-sm:text-[var(--color-text-secondary)]">
                  {webhook.events.length === data.eventTypes.length
                    ? "All events"
                    : webhook.events.length === 1
                      ? webhook.events[0]
                      : `${webhook.events.length} events`}
                </TableCell>
                <TableCell className="whitespace-nowrap text-[var(--color-text-secondary)]">
                  {formatDay(webhook.createdAt)}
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
      )}

      <WebhookPanel
        webhook={selected}
        busy={busy}
        onClose={() => setOpenId(null)}
        onEdit={() => setDialog("edit")}
        onDelete={() => setDialog("delete")}
        onToggle={(enabled) =>
          void act(
            () => changeWebhook(selected!.id, { enabled }),
            enabled ? "Webhook is on" : "Webhook is off"
          )
        }
      />

      <Dialog
        open={dialog === "add" || dialog === "edit"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={dialog === "edit" ? "Edit webhook" : "Add a webhook"}
      >
        {(dialog === "add" || dialog === "edit") && data && (
          <WebhookForm
            eventTypes={data.eventTypes}
            initial={dialog === "edit" ? selected : null}
            onCancel={() => setDialog(null)}
            onSave={save}
          />
        )}
      </Dialog>

      <Dialog
        open={dialog === "delete"}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Delete this webhook?"
        description="Your server stops getting events, and the log of what was sent is deleted too."
      >
        <div className="flex justify-end gap-2">
          <Button
            variant="ghost"
            onClick={() => setDialog(null)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await deleteWebhook(selected!.id);
                setOpenId(null);
              }, "Webhook deleted")
            }
          >
            Delete webhook
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={secret !== null}
        onOpenChange={() => setSecret(null)}
        title="Webhook added"
        keepOpen
      >
        {secret && (
          <SecretReveal
            fields={[{ label: "Signing secret", value: secret }]}
            warning="Save this on your server now. It proves that an event comes from us, and you can't see it again."
            acknowledgeLabel="Done"
            onAcknowledge={() => setSecret(null)}
          />
        )}
      </Dialog>
    </div>
  );
}
