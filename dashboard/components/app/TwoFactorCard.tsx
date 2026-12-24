"use client";

import { useCallback, useEffect, useState } from "react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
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

/** What is open in the card. */
type Step =
  | { name: "idle" }
  | { name: "prove"; to: "turn-on" | "turn-off" | "new-codes" }
  | { name: "phone"; phone: NewPhone }
  | { name: "codes"; setupToken: string; codes: string[] };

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
      <Card className="flex items-center justify-between gap-4 p-6">
        <p className="text-caption">Couldn&apos;t load two-factor settings.</p>
        <Button variant="secondary" size="sm" onClick={() => void load()}>
          Try again
        </Button>
      </Card>
    );
  }
  if (!status) {
    return (
      <Card className="space-y-3 p-6">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </Card>
    );
  }

  const { mfaEnabled, recoveryCodesLeft } = status;
  const cancel = () => setStep({ name: "idle" });

  return (
    <Card className="space-y-5 p-6">
      <div className="flex items-start justify-between gap-6">
        <div>
          <p className="text-body font-medium text-[var(--color-text-primary)]">
            Two-factor authentication
          </p>
          <p className="text-caption mt-1 max-w-md">
            For your own dashboard login: the password and a code from your
            phone. Your app&apos;s users have their own setting.
          </p>
        </div>
        <Badge variant={mfaEnabled ? "success" : "neutral"}>
          {mfaEnabled ? "On" : "Off"}
        </Badge>
      </div>

      {step.name === "idle" && !mfaEnabled && (
        <Button
          variant="primary"
          onClick={() => setStep({ name: "prove", to: "turn-on" })}
        >
          Turn on
        </Button>
      )}

      {step.name === "idle" && mfaEnabled && (
        <>
          <p
            className={
              recoveryCodesLeft <= LOW_ON_CODES
                ? "text-caption text-[var(--color-danger)]"
                : "text-caption"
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
        </>
      )}

      {step.name !== "idle" && (
        <div className="max-w-sm border-t border-[var(--color-border)] pt-5">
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
        </div>
      )}
    </Card>
  );
}
