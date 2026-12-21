import {
  createContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  SentinelAuth,
  type SentinelAuthConfig,
  type SentinelAuthUser,
} from "@sentinelauth/sdk";
import {
  appearanceToStyle,
  type SentinelAuthAppearance,
} from "./appearance.js";

export const SentinelAuthContext = createContext<SentinelAuth | null>(null);

export type AuthStatus = "loading" | "authenticated" | "unauthenticated";

export interface AuthState {
  status: AuthStatus;
  user: SentinelAuthUser | null;
}

export const SentinelAuthStateContext = createContext<AuthState>({
  status: "loading",
  user: null,
});

export interface SentinelAuthProviderProps extends SentinelAuthConfig {
  children: ReactNode;
  /** Theme applied to every SentinelAuth component inside this provider. */
  appearance?: SentinelAuthAppearance;
}

/**
 * Wraps a subtree with one shared SentinelAuth instance and its auth state.
 *
 * The instance is created once and never recreated across re-renders:
 * recreating it mid-session would drop the in-memory access token.
 * Auth state starts as "loading" until the SDK has silently restored any
 * existing session, then follows sign-in, sign-out, refresh and changes
 * made in other tabs.
 */
export function SentinelAuthProvider({
  apiUrl,
  publishableKey,
  apiKey,
  storage,
  appearance,
  children,
}: SentinelAuthProviderProps) {
  const sdk = useMemo(
    () => new SentinelAuth({ apiUrl, publishableKey, apiKey, storage }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [state, setState] = useState<AuthState>({
    status: "loading",
    user: null,
  });

  useEffect(() => {
    let cancelled = false;
    const apply = () => {
      if (cancelled) return;
      const user = sdk.getUser();
      setState({ status: user ? "authenticated" : "unauthenticated", user });
    };
    const off = sdk.onAuthChange(() => {
      // Ignore changes during startup restore; `ready` settles the first state.
      sdk.ready.then(apply);
    });
    sdk.ready.then(apply);
    return () => {
      cancelled = true;
      off();
    };
  }, [sdk]);

  const themeStyle = useMemo(() => appearanceToStyle(appearance), [appearance]);
  const themed = Object.keys(themeStyle).length > 0;

  return (
    <SentinelAuthContext.Provider value={sdk}>
      <SentinelAuthStateContext.Provider value={state}>
        {themed ? (
          <div style={{ display: "contents", ...themeStyle }}>{children}</div>
        ) : (
          children
        )}
      </SentinelAuthStateContext.Provider>
    </SentinelAuthContext.Provider>
  );
}
