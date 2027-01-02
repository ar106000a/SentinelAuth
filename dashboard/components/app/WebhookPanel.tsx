"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, SidePanel } from "@/components/ui/SidePanel";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
  fetchDeliveries,
  resendDelivery,
  testWebhook,
  type Webhook,
  type WebhookDelivery,
} from "@/lib/api";
import { formatDateTime } from "@/lib/format-time";
import { useToast } from "@/lib/toast";

export function WebhookPanel({
  webhook,
  busy,
  onClose,
  onEdit,
  onToggle,
  onDelete,
}: {
  webhook: Webhook | null;
  busy: boolean;
  onClose: () => void;
  onEdit: () => void;
  onToggle: (enabled: boolean) => void;
  onDelete: () => void;
}) {
  return (
    <SidePanel
      open={webhook !== null}
      onOpenChange={(open) => !open && onClose()}
      title={webhook ? new URL(webhook.url).host : ""}
      description={webhook && `Added ${formatDateTime(webhook.createdAt)}`}
      footer={
        webhook && (
          <>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={onEdit}>
                Edit
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => onToggle(!webhook.enabled)}
              >
                {webhook.enabled ? "Turn off" : "Turn on"}
              </Button>
            </div>
            <Button variant="danger" onClick={onDelete}>
              Delete
            </Button>
          </>
        )
      }
    >
      {webhook && (
        <>
          <dl>
            <Detail label="Address" mono>
              {webhook.url}
            </Detail>
            <Detail label="Events" mono>
              {webhook.events.map((type) => (
                <span key={type} className="block">
                  {type}
                </span>
              ))}
            </Detail>
          </dl>
          {webhook.turnedOffAt && (
            <p role="alert" className="text-caption">
              We turned this off on {formatDateTime(webhook.turnedOffAt)}, after
              nothing got through for more than a day. Fix your server, send a
              test, and turn it on again.
            </p>
          )}
          <Deliveries key={webhook.id} webhookId={webhook.id} />
        </>
      )}
    </SidePanel>
  );
}

const STATUS = {
  delivered: <Badge variant="success">Delivered</Badge>,
  pending: <Badge variant="warning">Waiting</Badge>,
  failed: <Badge variant="danger">Failed</Badge>,
};

function outcome({ status, error, attempts, nextAttemptAt }: WebhookDelivery) {
  const times = attempts === 1 ? "1 attempt" : `${attempts} attempts`;
  if (status === "delivered") return times;
  if (attempts === 0) return "On its way.";
  const next = nextAttemptAt && `Next one at ${formatDateTime(nextAttemptAt)}.`;
  return [error, `${times}.`, next].filter(Boolean).join(" ");
}

function Deliveries({ webhookId }: { webhookId: string }) {
  const { toast } = useToast();
  const [list, setList] = useState<WebhookDelivery[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetchDeliveries(webhookId)
        .then(({ deliveries }) => {
          setList(deliveries);
          setFailed(false);
        })
        .catch(() => setFailed(true)),
    [webhookId]
  );
  useEffect(() => void load(), [load]);

  const send = async (
    what: string,
    action: () => Promise<{ delivery: WebhookDelivery }>
  ) => {
    setSending(what);
    try {
      const { delivery } = await action();
      toast(
        delivery.status === "delivered"
          ? { variant: "success", title: "Your server got it" }
          : {
              variant: "danger",
              title: delivery.error ?? "It didn't get through",
            }
      );
      await load();
    } catch (err) {
      toast({
        variant: "danger",
        title: err instanceof ApiError ? err.message : "Couldn't send it",
      });
    } finally {
      setSending(null);
    }
  };

  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="text-heading">Latest events</h3>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            Refresh
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={sending !== null}
            onClick={() => void send("test", () => testWebhook(webhookId))}
          >
            {sending === "test" ? "Sending…" : "Send a test"}
          </Button>
        </div>
      </div>
      {failed ? (
        <p role="alert" className="text-body">
          Couldn&apos;t load the events.
        </p>
      ) : !list ? (
        <div className="space-y-3 py-2" role="status" aria-label="Loading">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
        </div>
      ) : list.length === 0 ? (
        <p className="text-body text-[var(--color-text-secondary)]">
          Nothing sent yet.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--color-border)]">
          {list.map((delivery) => (
            <li key={delivery.id}>
              <details className="group py-2.5">
                <summary className="flex cursor-pointer items-center gap-2.5">
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)] transition-transform group-open:rotate-90"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-[0.8125rem] leading-5">
                      {delivery.eventType}
                    </span>
                    <span className="text-caption block">
                      {formatDateTime(delivery.createdAt)}
                    </span>
                  </span>
                  {STATUS[delivery.status]}
                </summary>
                <p className="text-caption mt-2">{outcome(delivery)}</p>
                <pre className="mt-2 overflow-x-auto rounded-[var(--radius-sm)] bg-[var(--color-field)] p-3 font-mono text-xs leading-5">
                  {JSON.stringify(JSON.parse(delivery.body), null, 2)}
                </pre>
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-2"
                  disabled={sending !== null}
                  onClick={() =>
                    void send(delivery.id, () => resendDelivery(delivery.id))
                  }
                >
                  {sending === delivery.id ? "Sending…" : "Send again"}
                </Button>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
