import { useEffect, useRef, type ReactNode } from "react";
import { useAuth } from "./useAuth.js";

/** Renders children only when a user is signed in. */
export function SignedIn({ children }: { children: ReactNode }) {
  const { isSignedIn } = useAuth();
  return isSignedIn ? <>{children}</> : null;
}

/** Renders children only once the session check finished and nobody is signed in. */
export function SignedOut({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  return status === "unauthenticated" ? <>{children}</> : null;
}

export interface RequireAuthProps {
  children: ReactNode;
  /** Shown while the session is being restored, and while redirecting. */
  fallback?: ReactNode;
  /**
   * Called when nobody is signed in, e.g. `() => router.replace("/login")`.
   * Defaults to a full-page redirect to `redirectTo`, if given.
   */
  onUnauthenticated?: () => void;
  /** Where to send signed-out users when `onUnauthenticated` is not given. */
  redirectTo?: string;
}

/**
 * Protects a page or layout: renders children for signed-in users, and
 * redirects everyone else once the session check has finished. Also
 * reacts when the session ends while the page is open (sign-out in
 * another tab, refresh token expired).
 *
 * This is a UX guard, not access control: your backend must verify the
 * access token on every request.
 */
export function RequireAuth({
  children,
  fallback = null,
  onUnauthenticated,
  redirectTo,
}: RequireAuthProps) {
  const { status } = useAuth();
  // Keep the latest callback without re-running the redirect on every render.
  const onUnauthRef = useRef(onUnauthenticated);
  useEffect(() => {
    onUnauthRef.current = onUnauthenticated;
  });

  useEffect(() => {
    if (status !== "unauthenticated") return;
    if (onUnauthRef.current) onUnauthRef.current();
    else if (redirectTo && typeof window !== "undefined")
      window.location.assign(redirectTo);
  }, [status, redirectTo]);

  return status === "authenticated" ? <>{children}</> : <>{fallback}</>;
}
