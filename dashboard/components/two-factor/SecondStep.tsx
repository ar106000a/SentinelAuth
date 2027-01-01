"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PlainTitle } from "@/components/shell/PlainPage";
import { OtpInput } from "@/components/auth/OtpInput";
import { NewPhoneFlow } from "@/components/two-factor/NewPhoneFlow";
import {
  confirmPhoneReplacement,
  errorText,
  finishPhoneReplacement,
  startPhoneReplacement,
  verifySecondStep,
  type DashboardLogin,
  type NewPhone,
} from "@/lib/api";

interface SecondStepProps {
  sessionChallenge: string;
  onSignedIn: (login: DashboardLogin) => void;
  /** Back to email and password. */
  onRestart: () => void;
}

const linkStyle =
  "text-body py-1 underline underline-offset-[3px] disabled:opacity-60";

/** Signing in with two-factor on: an app code, or a recovery code. */
export function SecondStep({
  sessionChallenge,
  onSignedIn,
  onRestart,
}: SecondStepProps) {
  const [mode, setMode] = useState<"app" | "recovery">("app");
  const [code, setCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [phone, setPhone] = useState<NewPhone | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await step();
    } catch (err) {
      setCode("");
      setError(errorText(err));
      setBusy(false);
      return;
    }
    // Signed in: stays busy until the dashboard opens.
  };

  if (phone) {
    return (
      <>
        <PlainTitle title="Set up your new phone" />
        <NewPhoneFlow
          phone={phone}
          confirm={async (setupToken, appCode) =>
            (await confirmPhoneReplacement(setupToken, appCode)).recoveryCodes
          }
          finish={async (setupToken) =>
            onSignedIn(await finishPhoneReplacement(setupToken))
          }
          doneLabel="Use the new phone and sign in"
        />
      </>
    );
  }

  const signIn = (e: FormEvent) => {
    e.preventDefault();
    void run(async () =>
      onSignedIn(
        await verifySecondStep(
          sessionChallenge,
          mode === "app" ? { code } : { recoveryCode }
        )
      )
    );
  };

  return (
    <form onSubmit={signIn} className="space-y-4">
      {mode === "app" ? (
        <>
          <PlainTitle title="Enter your code">
            Enter the code from your authenticator app.
          </PlainTitle>
          <OtpInput value={code} onChange={setCode} disabled={busy} />
        </>
      ) : (
        <>
          <PlainTitle title="Use a recovery code">
            Enter one of the recovery codes you saved. It works once.
          </PlainTitle>
          <Input
            label="Recovery code"
            className="font-mono tracking-tighter"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            autoFocus
            required
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
            disabled={busy}
            value={recoveryCode}
            onChange={(e) => setRecoveryCode(e.target.value)}
          />
        </>
      )}

      {error && (
        <p role="alert" className="text-caption text-[var(--color-danger)]">
          {error}
        </p>
      )}

      <Button
        type="submit"
        variant="primary"
        className="w-full"
        disabled={
          busy || (mode === "app" ? code.length !== 6 : !recoveryCode.trim())
        }
      >
        {mode === "app" ? "Sign in" : "Sign in once"}
      </Button>

      {mode === "recovery" && (
        <Button
          variant="secondary"
          className="w-full"
          disabled={busy || !recoveryCode.trim()}
          onClick={() =>
            void run(async () => {
              setPhone(
                await startPhoneReplacement(sessionChallenge, recoveryCode)
              );
              setBusy(false);
            })
          }
        >
          I lost my phone: set up a new one
        </Button>
      )}

      <div className="flex flex-wrap justify-between gap-2">
        <button
          type="button"
          className={linkStyle}
          disabled={busy}
          onClick={() => {
            setMode(mode === "app" ? "recovery" : "app");
            setError(null);
          }}
        >
          {mode === "app" ? "Use a recovery code" : "Use my authenticator app"}
        </button>
        <button
          type="button"
          className={linkStyle}
          disabled={busy}
          onClick={onRestart}
        >
          Start again
        </button>
      </div>
    </form>
  );
}
