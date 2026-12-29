import {
  SentinelAuthProvider as ReactProvider,
  useAuth,
  type SentinelAuthProviderProps as ReactProviderProps,
} from "@sentinelauth/react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { SIGNED_IN } from "./signed-in";

export type SentinelAuthProviderProps = Omit<
  ReactProviderProps,
  "storage" | "apiKey"
>;

/**
 * The provider of `@sentinelauth/react` for an app whose own server keeps the
 * session. Its components and hooks work inside it as usual.
 */
export function SentinelAuthProvider(props: SentinelAuthProviderProps) {
  const [storage] = useState(ownServerStorage);
  return (
    <ReactProvider {...props} storage={storage}>
      {props.children}
      <FollowServer />
    </ReactProvider>
  );
}

/**
 * Signs this tab out when the server has no session any more, for example after
 * a password reset on another device. The tab's own access token can outlast it,
 * and a sign-in page that goes by `isSignedIn` would then send people back to a
 * page that sends them to sign in, without end.
 */
function FollowServer() {
  const { isSignedIn, signOut } = useAuth();
  const pathname = usePathname();
  useEffect(() => {
    if (isSignedIn && !hasServerSession()) void signOut();
  }, [pathname, isSignedIn, signOut]);
  return null;
}

const hasServerSession = () =>
  document.cookie.split("; ").includes(`${SIGNED_IN}=1`);

const isRefreshToken = (key: string) => key.startsWith("sentinel_rt_");

/**
 * The SDK can already leave the refresh token to a server: the custom domain.
 * It remembers in its storage whether to, and where. This storage says "yes, at
 * this page's own address", and never keeps a refresh token.
 */
function ownServerStorage() {
  const values = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      // The server renders the provider too, and has no storage.
      if (typeof window === "undefined") return null;
      if (isRefreshToken(key)) {
        forgetOldToken(key);
        return null;
      }
      return (
        values.get(key) ??
        (key.startsWith("sentinel_meta_") ? transport() : null)
      );
    },
    setItem(key: string, value: string) {
      if (!isRefreshToken(key)) values.set(key, value);
    },
    removeItem(key: string) {
      values.delete(key);
    },
  };
}

/** `TransportMeta` in the SDK. "cookie" makes it look for a session at once. */
function transport(): string {
  return JSON.stringify({
    marker: hasServerSession() ? "cookie" : "body",
    hostUrl: window.location.origin,
    version: 0,
    preferHost: true,
  });
}

/** Left by an app that used the SDK without this package before. */
function forgetOldToken(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage is blocked, so there is nothing in it.
  }
}
