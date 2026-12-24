import { useEffect, useRef } from "react";
import type { SentinelAuthRecoveryCodesElement } from "@sentinelauth/sdk/components";
import { hostProps, type SentinelAuthElementProps } from "./appearance.js";
import { useRegisterComponents } from "./useRegisterComponents.js";
import { useSentinelAuth } from "./useSentinelAuth.js";

export interface SentinelAuthRecoveryCodesProps extends SentinelAuthElementProps {
  /** The user saved new codes, and the old ones stopped working. */
  onRenewed?: () => void;
}

/**
 * How many recovery codes the user has left, and a way to make new ones.
 * Shows nothing while two-factor is off.
 */
export function SentinelAuthRecoveryCodes({
  onRenewed,
  className,
  style,
  appearance,
}: SentinelAuthRecoveryCodesProps) {
  const { sdk } = useSentinelAuth();
  const registered = useRegisterComponents();
  const elementRef = useRef<SentinelAuthRecoveryCodesElement | null>(null);

  // Apart from the listener below: setSdk() asks the API for the status, and
  // a new onRenewed on every render must not ask again.
  useEffect(() => {
    if (registered) elementRef.current?.setSdk(sdk);
  }, [registered, sdk]);

  useEffect(() => {
    const el = elementRef.current;
    if (!registered || !el) return;
    const handleRenewed = () => onRenewed?.();
    el.addEventListener("sentinel-recovery-codes-renewed", handleRenewed);
    return () =>
      el.removeEventListener("sentinel-recovery-codes-renewed", handleRenewed);
  }, [registered, onRenewed]);

  if (!registered) return null;

  return (
    // @ts-expect-error custom element not in JSX.IntrinsicElements
    <sentinel-auth-recovery-codes
      ref={elementRef}
      {...hostProps({ className, style, appearance })}
    />
  );
}
