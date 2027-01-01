import { useCallback, useContext, type ReactNode } from "react";
import type { SentinelAuthClient } from "./client.js";
import { SentinelAuthContext } from "./SentinelAuthProvider.js";

function useAuthContext() {
  const context = useContext(SentinelAuthContext);
  if (!context) {
    throw new Error(
      "SentinelAuth: put <SentinelAuthProvider> around this component."
    );
  }
  return context;
}

/** The client, for everything `useAuth()` doesn't have. */
export function useSentinelAuth(): SentinelAuthClient {
  return useAuthContext().sdk;
}

/**
 * The current session. `getToken()` resolves to an access token for your own
 * backend that is valid for at least 30 seconds, or to null when signed out or
 * offline.
 */
export function useAuth() {
  const { sdk, state } = useAuthContext();
  const signOut = useCallback(async () => {
    try {
      await sdk.logout();
    } catch {
      // The session is gone from the phone even if the server wasn't told.
    }
  }, [sdk]);
  const getToken = useCallback(() => sdk.getValidAccessToken(), [sdk]);

  return {
    ...state,
    isLoaded: state.status !== "loading",
    isSignedIn: state.status === "authenticated",
    signOut,
    getToken,
  };
}

/** Shows its children only while a user is signed in, and not when offline. */
export function SignedIn({ children }: { children: ReactNode }) {
  return useAuth().isSignedIn ? <>{children}</> : null;
}

/** Shows its children only once it is certain that nobody is signed in. */
export function SignedOut({ children }: { children: ReactNode }) {
  return useAuth().status === "unauthenticated" ? <>{children}</> : null;
}
