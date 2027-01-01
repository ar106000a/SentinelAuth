import { useSentinelAuth, type MfaProof } from "@sentinelauth/expo";
import { useEffect, useState } from "react";
import { Action, Body, Input, useTask } from "./ui";

/**
 * Asks for the password again, or for an emailed code if the account has no
 * password (it was created with Google on your website).
 */
export function useOwnerProof() {
  const sdk = useSentinelAuth();
  const { error: loadError, run } = useTask();
  const [account, setAccount] =
    useState<Awaited<ReturnType<typeof sdk.getMfaStatus>>>();
  const [secret, setSecret] = useState("");
  const [sent, setSent] = useState("");

  const load = () => run(async () => setAccount(await sdk.getMfaStatus()));
  useEffect(() => {
    void load();
    // Once, when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const proof: MfaProof = account?.hasPassword
    ? { password: secret }
    : { emailCode: secret.trim() };

  const field = !account ? (
    loadError ? (
      <>
        <Body>{loadError}</Body>
        <Action title="Try again" onPress={load} />
      </>
    ) : null
  ) : account.hasPassword ? (
    <Input
      label="Your password"
      value={secret}
      onChangeText={setSecret}
      secureTextEntry
      autoComplete="current-password"
    />
  ) : (
    <>
      <Action
        title="Email me a code"
        onPress={() =>
          run(async () => setSent((await sdk.sendMfaEmailCode()).message))
        }
      />
      <Body>{loadError || sent}</Body>
      <Input
        label="Code from the email"
        value={secret}
        onChangeText={setSecret}
        inputMode="numeric"
        autoComplete="one-time-code"
      />
    </>
  );

  return { account, field, proof, ready: Boolean(account && secret) };
}
