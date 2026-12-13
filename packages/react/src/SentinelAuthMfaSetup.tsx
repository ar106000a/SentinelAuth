import { hostProps, type SentinelAuthElementProps } from "./appearance.js";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { useSentinelAuth } from "./useSentinelAuth.js";
import { useRegisterComponents } from "./useRegisterComponents.js";
import type { SentinelAuthMfaSetupElement } from "@sentinelauth/sdk/components";

export interface SentinelAuthMfaSetupProps extends SentinelAuthElementProps {
  onSuccess?: () => void;
  onError?: (error: { message: string }) => void;
}

/** Optional imperative handle. The component shows its own
 * "Set up authenticator app" button, so a ref is only needed to start
 * setup from your own button:
 *
 *   const setupRef = useRef<SentinelAuthMfaSetupHandle>(null);
 *   <SentinelAuthMfaSetup ref={setupRef} onSuccess={...} />
 *   <button onClick={() => setupRef.current?.start()}>Enable MFA</button>
 */
export interface SentinelAuthMfaSetupHandle {
  start: () => Promise<void>;
}

export const SentinelAuthMfaSetup = forwardRef<
  SentinelAuthMfaSetupHandle,
  SentinelAuthMfaSetupProps
>(function SentinelAuthMfaSetup(
  { onSuccess, onError, className, style, appearance },
  forwardedRef
) {
  const { sdk } = useSentinelAuth();
  const registered = useRegisterComponents();
  const elementRef = useRef<SentinelAuthMfaSetupElement | null>(null);

  useImperativeHandle(
    forwardedRef,
    () => ({
      start: async () => {
        await elementRef.current?.start();
      },
    }),
    // elementRef.current itself isn't a dependency -- this handle's
    // closure calls through the ref at invocation time, not at
    // creation time, so it always reaches whatever element currently
    // exists rather than needing to be recreated when the element
    // mounts/unmounts.
    []
  );

  useEffect(() => {
    if (!registered) return;
    const el = elementRef.current;
    if (!el) return;

    el.setSdk(sdk);

    const handleComplete = () => {
      onSuccess?.();
    };

    el.addEventListener("sentinel-mfa-setup-complete", handleComplete);

    return () => {
      el.removeEventListener("sentinel-mfa-setup-complete", handleComplete);
    };
  }, [registered, sdk, onSuccess, onError]);

  if (!registered) {
    return null;
  }

  return (
    // @ts-expect-error custom element not in JSX.IntrinsicElements
    <sentinel-auth-mfa-setup
      ref={elementRef}
      {...hostProps({ className, style, appearance })}
    />
  );
});
