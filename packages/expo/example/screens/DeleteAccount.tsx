import { useSentinelAuth } from "@sentinelauth/expo";
import { useState } from "react";
import { Action, Body, ErrorText, Input, Page, Title, useTask } from "./ui";
import { useOwnerProof } from "./useOwnerProof";

/** Apple and Google Play both require this in an app where people can sign up. */
export function DeleteAccount({ onCancel }: { onCancel: () => void }) {
  const sdk = useSentinelAuth();
  const { account, field, proof, ready } = useOwnerProof();
  const { busy, error, run } = useTask();
  const [code, setCode] = useState("");

  const remove = () =>
    run(async () => {
      // Delete what your own server stores about this person first: afterwards
      // there is no token left to ask it with.
      await sdk.deleteAccount(undefined, {
        ...proof,
        ...(account?.mfaEnabled && { code: code.trim() }),
      });
      // The user is signed out now, and useAuth() shows it.
    });

  return (
    <Page>
      <Title>Delete my account</Title>
      <Body>This deletes your account for good. There is no way back.</Body>
      {field}
      {account?.mfaEnabled && (
        <Input
          label="Code from your authenticator app"
          value={code}
          onChangeText={setCode}
          inputMode="numeric"
          autoComplete="one-time-code"
        />
      )}
      <ErrorText>{error}</ErrorText>
      <Action
        title="Delete my account"
        onPress={remove}
        disabled={busy || !ready}
      />
      <Action title="Cancel" onPress={onCancel} disabled={busy} />
    </Page>
  );
}
