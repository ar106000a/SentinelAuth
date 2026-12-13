import { hostProps, type SentinelAuthElementProps } from "./appearance.js";
import { useEffect, useRef } from "react";
import { useSentinelAuth } from "./useSentinelAuth.js";
import { useRegisterComponents } from "./useRegisterComponents.js";
import type { SentinelAuthLogoutElement } from "@sentinelauth/sdk/components";

export interface SentinelAuthLogoutButtonProps extends SentinelAuthElementProps {
  onSuccess?: (result: { message: string }) => void;
  onError?: (error: { message: string }) => void;
  /** Button text. Defaults to "Logout". */
  label?: string;
}

export function SentinelAuthLogoutButton({
  onSuccess,
  onError,
  label,
  className,
  style,
  appearance,
}: SentinelAuthLogoutButtonProps) {
  const { sdk } = useSentinelAuth();
  const registered = useRegisterComponents();
  const elementRef = useRef<SentinelAuthLogoutElement | null>(null);

  useEffect(() => {
    if (!registered) return;
    const el = elementRef.current;
    if (!el) return;

    el.setSdk(sdk);

    const handleComplete = (e: Event) => {
      onSuccess?.((e as CustomEvent<{ message: string }>).detail);
    };

    // sentinel-auth-logout-button dispatches a real error event
    // (SENT-1143 requirement #6: "don't fail silently") -- same
    // genuine wiring as yesterday's mfa-disable, not interface
    // symmetry carried forward unused.
    const handleError = (e: Event) => {
      onError?.((e as CustomEvent<{ message: string }>).detail);
    };

    el.addEventListener("sentinel-logout-complete", handleComplete);
    el.addEventListener("sentinel-logout-error", handleError);

    return () => {
      el.removeEventListener("sentinel-logout-complete", handleComplete);
      el.removeEventListener("sentinel-logout-error", handleError);
    };
  }, [registered, sdk, onSuccess, onError]);

  if (!registered) {
    return null;
  }

  return (
    // @ts-expect-error custom element not in JSX.IntrinsicElements
    <sentinel-auth-logout-button
      ref={elementRef}
      label={label}
      {...hostProps({ className, style, appearance })}
    />
  );
}
