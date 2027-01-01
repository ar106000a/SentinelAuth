import type { SentinelAuthUser } from "@sentinelauth/sdk/core";
import { createContext, useEffect, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import {
  SentinelAuthClient,
  type AuthStatus,
  type SentinelAuthClientConfig,
} from "./client.js";

export interface AuthState {
  status: AuthStatus;
  user: SentinelAuthUser | null;
}

export const SentinelAuthContext = createContext<{
  sdk: SentinelAuthClient;
  state: AuthState;
} | null>(null);

export interface SentinelAuthProviderProps extends SentinelAuthClientConfig {
  children: ReactNode;
}

/**
 * Put this around your app. It keeps one client for as long as the app runs,
 * so changing the props later has no effect.
 */
export function SentinelAuthProvider({
  children,
  ...config
}: SentinelAuthProviderProps) {
  const [sdk] = useState(() => new SentinelAuthClient(config));
  const [state, setState] = useState<AuthState>({
    status: "loading",
    user: null,
  });

  useEffect(() => {
    let latest = 0;
    const update = async () => {
      const turn = ++latest;
      const session = await sdk.getSession();
      if (turn === latest) setState(session);
    };
    const onChange = () => void update();

    onChange();
    const off = sdk.onAuthChange(onChange);
    // Also when a stored session ends that was never confirmed: there was no
    // access token then, so "auth-change" stays silent.
    sdk.addEventListener("signed-out", onChange);
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") void sdk.reconnect().then(update);
    });
    return () => {
      latest = Infinity;
      off();
      sdk.removeEventListener("signed-out", onChange);
      appState.remove();
    };
  }, [sdk]);

  return (
    <SentinelAuthContext.Provider value={{ sdk, state }}>
      {children}
    </SentinelAuthContext.Provider>
  );
}
