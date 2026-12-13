import { hostProps, type SentinelAuthElementProps } from "./appearance.js";
import { useEffect, useRef } from "react";
import { useRegisterComponents } from "./useRegisterComponents.js";
import type { LoginResponse, MfaVerifyResponse } from "@sentinelauth/types";
import type { SentinelAuthFlowElement } from "@sentinelauth/sdk/components";
import { useSentinelAuth } from "./useSentinelAuth.js";

export interface SentinelAuthLoginFlowProps extends SentinelAuthElementProps {
  /** Called when login completes fully -- whether or not MFA was involved.
   * Mirrors the underlying component's unified sentinel-auth-complete
   * event (Week 9 design: tenants shouldn't need to care which path
   * was taken, only that authentication finished). */
  onSuccess?: (result: LoginResponse | MfaVerifyResponse) => void;
  onError?: (error: { message: string }) => void;
  /** Called when the user clicks "Forgot password?", e.g. `() => router.push("/forgot-password")`. */
  onForgotPassword?: () => void;
}

export function SentinelAuthLoginFlow({
  onSuccess,
  onError,
  onForgotPassword,
  className,
  style,
  appearance,
}: SentinelAuthLoginFlowProps) {
  const { sdk } = useSentinelAuth();
  const registered = useRegisterComponents();
  const elementRef = useRef<SentinelAuthFlowElement | null>(null);

  useEffect(() => {
    const el = elementRef.current;
    if (!registered || !el) return;

    el.setSdk(sdk);

    const handleComplete = (e: Event) => {
      onSuccess?.((e as CustomEvent<LoginResponse | MfaVerifyResponse>).detail);
    };

    // eslint-disable-next-line
    const handleError = (e: Event) => {
      onError?.((e as CustomEvent<{ message: string }>).detail);
    };

    // sentinel-auth-flow only actually dispatches -complete on either
    // path (login-only success, or MFA-completed success) -- there's
    // no separate top-level error event on the orchestrator itself
    // (Week 9 design: errors surface inline on the login-form/otp-input
    // children, not bubbled to a flow-level error event). Wiring
    // handleError here is a forward-looking no-op today, kept for
    // interface symmetry with components that DO emit one (Wednesday's
    // MFA setup wrapper will actually use it).
    el.addEventListener("sentinel-auth-complete", handleComplete);

    // The login form's "Forgot password?" link only emits an event, so the
    // host app stays in charge of routing.
    const handleForgot = () => onForgotPassword?.();
    el.addEventListener("sentinel-forgot-password-requested", handleForgot);

    return () => {
      el.removeEventListener("sentinel-auth-complete", handleComplete);
      el.removeEventListener(
        "sentinel-forgot-password-requested",
        handleForgot
      );
    };
  }, [registered, sdk, onSuccess, onError, onForgotPassword]);

  if (!registered) {
    return null;
  }

  // The custom element is not in JSX.IntrinsicElements. The error is
  // suppressed here, once, inside the package; no tenant ever sees it.
  return (
    // @ts-expect-error custom element not in JSX.IntrinsicElements
    <sentinel-auth-flow
      ref={elementRef}
      {...hostProps({ className, style, appearance })}
    />
  );
}
