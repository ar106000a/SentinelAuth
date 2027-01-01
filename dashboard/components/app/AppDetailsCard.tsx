"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { SettingRow } from "@/components/ui/SettingRow";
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
    <>
      <SettingRow
        title="App name"
        htmlFor="app-name"
        description="Your users see it in their authenticator app and in some emails. Anyone who already set up two-factor keeps the old name there."
      >
        <form onSubmit={save} className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Input
              id="app-name"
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
            disabled={saving || name.trim().length < 2 || name.trim() === saved}
          >
            {saving ? "Saving…" : "Save name"}
          </Button>
        </form>
      </SettingRow>
      <SettingRow
        title="Tenant ID"
        description="Identifies your app, for example in your JWKS URL. It never changes and isn't secret."
      >
        <CopyableField label="Tenant ID" value={tenantId} hideLabel />
      </SettingRow>
    </>
  );
}
