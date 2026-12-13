import { useCallback, useContext } from "react";
import { SentinelAuthStateContext } from "./SentinelAuthProvider.js";
import { useSentinelAuth } from "./useSentinelAuth.js";

/**
 * Everything most apps need about the current session:
 *
 *   const { isLoaded, isSignedIn, user, signOut, getToken } = useAuth();
 *
 * `isLoaded` is false until the SDK has restored any existing session on
 * page load. `getToken()` resolves to an access token valid for at least
 * 30 seconds (refreshing if needed): send it to your own backend as
 * `Authorization: Bearer <token>` and verify it there.
 */
export function useAuth() {
  const { sdk } = useSentinelAuth();
  const { status, user } = useContext(SentinelAuthStateContext);

  const signOut = useCallback(async () => {
    try {
      await sdk.logout();
    } catch {
      // logout() always clears the local session, even if the API call fails.
    }
  }, [sdk]);

  const getToken = useCallback(() => sdk.getValidAccessToken(), [sdk]);

  return {
    status,
    isLoaded: status !== "loading",
    isSignedIn: status === "authenticated",
    user,
    signOut,
    getToken,
  };
}
