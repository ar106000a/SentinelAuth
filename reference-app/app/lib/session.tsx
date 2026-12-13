"use client";

import { useSentinelAuth } from "@sentinelauth/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { decodeAccessToken, type SessionUser } from "./jwt";

type Status = "loading" | "authenticated" | "unauthenticated";

interface SessionValue {
  status: Status;
  user: SessionUser | null;
  /** Re-read the SDK's in-memory access token (call after a login completes). */
  sync: () => void;
  /** Set when the session ended on its own (expiry, sign-out in another tab). */
  endedReason: "expired" | "signed-out" | null;
}

const SessionContext = createContext<SessionValue | null>(null);

/**
 * App-level session state built on the SentinelAuth SDK.
 *
 * On load, `sdk.ready` resolves after the SDK has silently restored any
 * existing session (refresh token in an HttpOnly cookie or storage,
 * depending on the tenant's transport). After that, the access token is
 * in memory and we derive the signed-in user from its claims. The SDK's
 * `session-expired` and `signed-out` events keep every tab in step.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const { sdk } = useSentinelAuth();
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<SessionUser | null>(null);
  const [endedReason, setEndedReason] =
    useState<SessionValue["endedReason"]>(null);

  const sync = useCallback(() => {
    const token = sdk.getAccessToken();
    const next = token ? decodeAccessToken(token) : null;
    setUser(next);
    setStatus(next ? "authenticated" : "unauthenticated");
    if (next) setEndedReason(null);
  }, [sdk]);

  useEffect(() => {
    let cancelled = false;
    sdk.ready.then(() => {
      if (!cancelled) sync();
    });

    const onExpired = () => {
      setEndedReason("expired");
      sync();
    };
    const onSignedOut = () => {
      setEndedReason("signed-out");
      sync();
    };
    sdk.addEventListener("session-expired", onExpired);
    sdk.addEventListener("signed-out", onSignedOut);
    return () => {
      cancelled = true;
      sdk.removeEventListener("session-expired", onExpired);
      sdk.removeEventListener("signed-out", onSignedOut);
    };
  }, [sdk, sync]);

  return (
    <SessionContext.Provider value={{ status, user, sync, endedReason }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession() must be used inside <SessionProvider>.");
  return value;
}
