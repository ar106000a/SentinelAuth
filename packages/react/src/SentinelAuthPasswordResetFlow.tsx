import { hostProps, type SentinelAuthElementProps } from "./appearance.js";
import { useEffect, useRef } from "react";
import { useRegisterComponents } from "./useRegisterComponents.js";
import type { SentinelAuthPasswordResetFlowElement } from "@sentinelauth/sdk/components";
import { useSentinelAuth } from "./useSentinelAuth.js";

export interface SentinelAuthPasswordResetFlowProps extends SentinelAuthElementProps {
  onSuccess?: (result: { email: string; message: string }) => void;
  onError?: (error: { message: string }) => void;
}

export function SentinelAuthPasswordResetFlow({
  onSuccess,
  onError,
  className,
  style,
  appearance,
}: SentinelAuthPasswordResetFlowProps) {
  const { sdk } = useSentinelAuth();
  const registered = useRegisterComponents();
  const elementRef = useRef<SentinelAuthPasswordResetFlowElement | null>(null);

  useEffect(() => {
    const el = elementRef.current;
    if (!registered || !el) return;

    el.setSdk(sdk);

    const handleComplete = (e: Event) => {
      onSuccess?.(
        (e as CustomEvent<{ email: string; message: string }>).detail
      );
    };

    el.addEventListener("sentinel-password-reset-complete", handleComplete);

    return () => {
      el.removeEventListener(
        "sentinel-password-reset-complete",
        handleComplete
      );
    };
  }, [registered, sdk, onSuccess, onError]);

  if (!registered) {
    return null;
  }

  return (
    // @ts-expect-error custom element not in JSX.IntrinsicElements
    <sentinel-auth-password-reset-flow
      ref={elementRef}
      {...hostProps({ className, style, appearance })}
    />
  );
}
