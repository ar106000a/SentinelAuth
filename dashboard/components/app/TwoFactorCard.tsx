"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import {
  SettingRow,
  SettingRowError,
  SettingRowSkeleton,
} from "@/components/ui/SettingRow";
import { NewPhoneFlow } from "@/components/two-factor/NewPhoneFlow";
import { OwnerProofForm } from "@/components/two-factor/OwnerProofForm";
import { RecoveryCodes } from "@/components/two-factor/RecoveryCodes";
import {
  confirmTwoFactor,
  errorText,
  fetchTwoFactorStatus,
  finishTwoFactor,
  startNewRecoveryCodes,
  startTwoFactor,
  turnOffTwoFactor,
  type NewPhone,
  type TwoFactorStatus,
} from "@/lib/api";
import { useToast } from "@/lib/toast";

/** What is open in the dialog. */
type Step =
  | { name: "idle" }
  | { name: "prove"; to: "turn-on" | "turn-off" | "new-codes" }
  | { name: "phone"; phone: NewPhone }
  | { name: "codes"; setupToken: string; codes: string[] };

const TITLES = {
  "turn-on": "Turn on two-factor",
  "turn-off": "Turn off two-factor?",
  "new-codes": "Make new recovery codes",
};
const LOW_ON_CODES = 3;

/** Settings → two-factor for the customer's own dashboard login. */
export function TwoFactorCard() {
  const { toast } = useToast();
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [step, setStep] = useState<Step>({ name: "idle" });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await fetchTwoFactorStatus());
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const done = async (title: string) => {
    setStep({ name: "idle" });
    toast({ variant: "success", title });
    await load();
  };

  if (loadError) {
    return (
      <SettingRowError
        title="Two-factor authentication"
        onRetry={() => void load()}
      />
    );
  }
  if (!status) return <SettingRowSkeleton />;

  const { mfaEnabled, recoveryCodesLeft } = status;
  const cancel = () => setStep({ name: "idle" });

  return (
    <SettingRow
      title="Two-factor authentication"
      badge={
        <Badge variant={mfaEnabled ? "success" : "neutral"}>
          {mfaEnabled ? "On" : "Off"}
        </Badge>
      }
      description="For your own dashboard login: the password and a code from your phone. Your app's users have their own setting."
    >
      {mfaEnabled ? (
        <div className="space-y-4">
          <p
            className={
              recoveryCodesLeft <= LOW_ON_CODES
                ? "text-body text-[var(--color-danger)]"
                : "text-body"
            }
          >
            {recoveryCodesLeft === 0
              ? "You have no recovery codes left. Without them, losing your phone locks you out."
              : `${recoveryCodesLeft} recovery ${recoveryCodesLeft === 1 ? "code" : "codes"} left.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => setStep({ name: "prove", to: "new-codes" })}
            >
              Make new recovery codes
            </Button>
            <Button
              variant="ghost"
              onClick={() => setStep({ name: "prove", to: "turn-off" })}
            >
              Turn off
            </Button>
          </div>
        </div>
      ) : (
        <Button onClick={() => setStep({ name: "prove", to: "turn-on" })}>
          Turn on
        </Button>
      )}

      {step.name !== "idle" && (
        // A dialog per step, so that each starts in its own first field.
        <Dialog
          key={step.name}
          open
          onOpenChange={(open) => !open && cancel()}
          keepOpen={step.name !== "prove"}
          title={
            step.name === "prove"
              ? TITLES[step.to]
              : step.name === "phone"
                ? "Set up your phone"
                : "New recovery codes"
          }
        >
          {step.name === "prove" && step.to === "turn-on" && (
            <OwnerProofForm
              needsCode={false}
              submitLabel="Continue"
              onCancel={cancel}
              onSubmit={async (proof) =>
                setStep({ name: "phone", phone: await startTwoFactor(proof) })
              }
            />
          )}
          {step.name === "prove" && step.to === "new-codes" && (
            <OwnerProofForm
              needsCode
              submitLabel="Make new codes"
              onCancel={cancel}
              onSubmit={async (proof) => {
                const { setupToken, recoveryCodes } =
                  await startNewRecoveryCodes(proof);
                setSaveError(null);
                setStep({ name: "codes", setupToken, codes: recoveryCodes });
              }}
            >
              <p className="text-caption">
                Your old codes keep working until you confirm that you saved the
                new ones.
              </p>
            </OwnerProofForm>
          )}
          {step.name === "prove" && step.to === "turn-off" && (
            <OwnerProofForm
              needsCode
              submitLabel="Turn off"
              variant="danger"
              onCancel={cancel}
              onSubmit={async (proof) => {
                await turnOffTwoFactor(proof);
                await done("Two-factor turned off");
              }}
            >
              <p className="text-caption">
                After this your password alone opens the dashboard, with your
                keys and your users in it.
              </p>
            </OwnerProofForm>
          )}
          {step.name === "phone" && (
            <NewPhoneFlow
              phone={step.phone}
              confirm={async (setupToken, code) =>
                (await confirmTwoFactor(setupToken, code)).recoveryCodes
              }
              finish={async (setupToken) => {
                await finishTwoFactor(setupToken);
                await done("Two-factor turned on");
              }}
              doneLabel="Turn on two-factor"
            />
          )}
          {step.name === "codes" && (
            <RecoveryCodes
              codes={step.codes}
              doneLabel="Use the new codes"
              busy={saving}
              error={saveError}
              onSaved={() => {
                setSaving(true);
                finishTwoFactor(step.setupToken)
                  .then(() => done("New recovery codes saved"))
                  .catch((err) => setSaveError(errorText(err)))
                  .finally(() => setSaving(false));
              }}
            />
          )}
        </Dialog>
      )}
    </SettingRow>
  );
}
