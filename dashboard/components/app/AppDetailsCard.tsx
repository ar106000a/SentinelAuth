"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { CopyableField } from "@/components/ui/SecretReveal";
import { ApiError, renameApp } from "@/lib/api";
import { useToast } from "@/lib/toast";

/** The app's name, which the admin can change, and its fixed ID. */
export function AppDetailsCard({
  tenantId,
  initialName,
}: {
  tenantId: string;
  initialName: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [saved, setSaved] = useState(initialName);
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(undefined);
    setSaving(true);
    try {
      const { tenantName } = await renameApp(name.trim());
      setSaved(tenantName);
      setName(tenantName);
      toast({ variant: "success", title: "App name saved" });
      // The top bar gets the name from the server.
      router.refresh();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't save the name. Check your connection and try again."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="space-y-5 p-6">
      <h2 className="text-body font-medium text-[var(--color-text-primary)]">
        Your app
      </h2>
      <form onSubmit={save} className="space-y-1.5">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Input
              label="App name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={error}
              maxLength={100}
              autoComplete="off"
              disabled={saving}
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            // Lines up with the input under its label.
            className="mt-[1.625rem]"
            disabled={saving || name.trim().length < 2 || name.trim() === saved}
          >
            {saving ? "Saving…" : "Save name"}
          </Button>
        </div>
        <p className="text-caption">
          Your users see it in their authenticator app and in some emails.
          Anyone who already set up two-factor keeps the old name there.
        </p>
      </form>
      <div className="space-y-1.5">
        <CopyableField label="Tenant ID" value={tenantId} />
        <p className="text-caption">
          Identifies your app, for example in your JWKS URL. It never changes
          and isn&apos;t secret.
        </p>
      </div>
    </Card>
  );
}
