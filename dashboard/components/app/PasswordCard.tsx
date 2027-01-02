"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { SettingRow } from "@/components/ui/SettingRow";
import { OwnerProofForm } from "@/components/two-factor/OwnerProofForm";
import { changePassword, errorText, fetchTwoFactorStatus } from "@/lib/api";
import { useToast } from "@/lib/toast";

/** Settings → the password of the customer's own dashboard login. */
export function PasswordCard({ onChanged }: { onChanged: () => void }) {
  const { toast } = useToast();
  /** Open, and whether it asks for the app's code as well. */
  const [dialog, setDialog] = useState<{ needsCode: boolean } | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    setError(null);
    setNewPassword("");
    try {
      const { mfaEnabled } = await fetchTwoFactorStatus();
      setDialog({ needsCode: mfaEnabled });
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <SettingRow
      title="Password"
      description="For your own dashboard login. Changing it signs out your other devices."
    >
      <Button variant="secondary" onClick={() => void open()}>
        Change password
      </Button>
      {error && (
        <p
          role="alert"
          className="text-caption mt-2 text-[var(--color-danger)]"
        >
          {error}
        </p>
      )}
      <Dialog
        open={dialog !== null}
        onOpenChange={(isOpen) => !isOpen && setDialog(null)}
        title="Change your password"
      >
        {dialog && (
          <OwnerProofForm
            needsCode={dialog.needsCode}
            submitLabel="Change password"
            onCancel={() => setDialog(null)}
            onSubmit={async (proof) => {
              await changePassword(proof, newPassword);
              toast({ variant: "success", title: "Password changed" });
              setDialog(null);
              onChanged();
            }}
            moreFields={
              <Input
                label="New password, at least 12 characters"
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={128}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            }
          />
        )}
      </Dialog>
    </SettingRow>
  );
}
