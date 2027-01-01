import { useAuth, useSentinelAuth } from "@sentinelauth/expo";
import { useState } from "react";
import { Linking, Share } from "react-native";
import { Action, Body, ErrorText, Input, Page, Title, useTask } from "./ui";
import { useOwnerProof } from "./useOwnerProof";

const APP_NAME = "SentinelAuth Example";

/** Turns two-factor on (key, first code, recovery codes) or off. */
export function TwoFactor({ onDone }: { onDone: () => void }) {
  const sdk = useSentinelAuth();
  const { user } = useAuth();
  const { account, field, proof, ready } = useOwnerProof();
  const { busy, error, run } = useTask();
  const [setup, setSetup] = useState<{ setupToken: string; secret: string }>();
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>();
  const [code, setCode] = useState("");

  const codeInput = (
    <Input
      label="6-digit code from the authenticator app"
      value={code}
      onChangeText={setCode}
      inputMode="numeric"
      autoComplete="one-time-code"
    />
  );
  const cancel = <Action title="Cancel" onPress={onDone} disabled={busy} />;

  // Step 3. Two-factor counts only from the last button on, so closing the app
  // before it locks nobody out.
  if (setup && recoveryCodes) {
    const text = recoveryCodes.join("\n");
    return (
      <Page>
        <Title>Save your recovery codes</Title>
        <Body>
          If you lose your phone, one of these gets you in. Each works once, and
          they cannot be shown again. Keep them somewhere other than this phone.
        </Body>
        <Body>{text}</Body>
        <Action
          title="Send them somewhere safe"
          onPress={() => Share.share({ message: text })}
        />
        <ErrorText>{error}</ErrorText>
        <Action
          title="I saved them: turn on two-factor"
          disabled={busy}
          onPress={() =>
            run(async () => {
              await sdk.enableMfa(undefined, setup.setupToken);
              onDone();
            })
          }
        />
        {cancel}
      </Page>
    );
  }

  // Step 2. A phone can't scan its own screen, so the key goes over as a link.
  if (setup) {
    const label = encodeURIComponent(`${APP_NAME}:${user?.email ?? ""}`);
    const link = `otpauth://totp/${label}?secret=${setup.secret}&issuer=${encodeURIComponent(APP_NAME)}`;
    return (
      <Page>
        <Title>Add the key to your authenticator app</Title>
        <Action
          title="Open my authenticator app"
          onPress={() =>
            run(() =>
              Linking.openURL(link).catch(() => {
                throw new Error(
                  "No authenticator app found. Install one, or enter the key by hand."
                );
              })
            )
          }
        />
        <Body>Or enter this key by hand:</Body>
        <Body>{setup.secret}</Body>
        {codeInput}
        <ErrorText>{error}</ErrorText>
        <Action
          title="Continue"
          disabled={busy || !code}
          onPress={() =>
            run(async () => {
              const result = await sdk.confirmMfa(
                undefined,
                setup.setupToken,
                code.trim()
              );
              setRecoveryCodes(result.recoveryCodes);
            })
          }
        />
        {cancel}
      </Page>
    );
  }

  const on = account?.mfaEnabled;
  return (
    <Page>
      <Title>Two-factor sign-in</Title>
      <Body>
        {on
          ? "It is on. To turn it off, confirm that it's you."
          : "Asks for a code from an authenticator app when you sign in."}
      </Body>
      {field}
      {on && codeInput}
      <ErrorText>{error}</ErrorText>
      <Action
        title={on ? "Turn it off" : "Set it up"}
        disabled={busy || !ready}
        onPress={() =>
          run(async () => {
            if (!on) return setSetup(await sdk.setupMfa(undefined, proof));
            await sdk.disableMfa(
              undefined,
              proof.password ?? "",
              code.trim(),
              proof.emailCode
            );
            onDone();
          })
        }
      />
      {cancel}
    </Page>
  );
}
