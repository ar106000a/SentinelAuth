import {
  SentinelAuthCore,
  type SentinelAuthUser,
} from "@sentinelauth/sdk/core";
import Constants from "expo-constants";
import { randomUUID } from "expo-crypto";
import { Platform } from "react-native";
import { SecureStorage } from "./storage.js";

const DEVICE_KEY = "sentinel_device";
const USER_KEY = "sentinel_user";

export interface SentinelAuthClientConfig {
  apiUrl: string;
  /** Your publishable key (pk_…) from Dashboard → API keys. */
  publishableKey: string;
  /**
   * The app's bundle id or package name, registered under Dashboard → Settings
   * → Mobile apps. Default: the one in app.json.
   */
  appId?: string;
}

/**
 * - `offline`: a session is stored, but the server can't be reached to confirm
 *   it. `user` is then the last one known, or null.
 */
export type AuthStatus =
  | "loading"
  | "authenticated"
  | "offline"
  | "unauthenticated";

export interface Session {
  status: Exclude<AuthStatus, "loading">;
  user: SentinelAuthUser | null;
}

function appIdFromConfig(): string | undefined {
  const config = Constants.expoConfig;
  return Platform.OS === "android"
    ? config?.android?.package
    : config?.ios?.bundleIdentifier;
}

/** The SentinelAuth client for a phone. */
export class SentinelAuthClient extends SentinelAuthCore {
  private storage: SecureStorage;
  /** Whose user is stored: an app can switch between test and live servers. */
  private scope: string;

  constructor({ apiUrl, publishableKey, appId }: SentinelAuthClientConfig) {
    // Anyone can read the text inside an app.
    if (!publishableKey?.startsWith("pk_")) {
      throw new Error(
        "SentinelAuth: publishableKey must be your publishable key (pk_…). Never put a secret key in an app."
      );
    }
    const id = appId ?? appIdFromConfig();
    if (!id) {
      throw new Error(
        "SentinelAuth: set ios.bundleIdentifier and android.package in app.json, or pass appId."
      );
    }
    const storage = new SecureStorage();
    super(
      { apiUrl, publishableKey, storage },
      {
        getDeviceId: () => deviceId(storage),
        headers: { "X-SentinelAuth-App": id },
        retryLostRefresh: true,
      }
    );
    this.storage = storage;
    this.scope = `${apiUrl} ${publishableKey}`;
    this.onAuthChange(({ user }) => {
      if (user) {
        void storage.setItem(
          USER_KEY,
          JSON.stringify({ scope: this.scope, user })
        );
      }
    });
    this.addEventListener("signed-out", () => {
      void storage.removeItem(USER_KEY);
    });
  }

  /** Who is signed in, once the stored session has been looked at. */
  async getSession(): Promise<Session> {
    await this.ready;
    const user = this.getUser();
    if (user) return { status: "authenticated", user };
    return (await this.hasUncheckedSession())
      ? { status: "offline", user: await this.lastUser() }
      : { status: "unauthenticated", user: null };
  }

  /** Tries again to confirm a stored session. Does nothing when there is none. */
  async reconnect(): Promise<void> {
    if (!(await this.hasUncheckedSession())) return;
    try {
      await this.refresh();
    } catch {
      // Still offline, or refused: getSession() knows which.
    }
  }

  override async hasUncheckedSession(): Promise<boolean> {
    try {
      return await super.hasUncheckedSession();
    } catch {
      // The storage can't be read right now, see SecureStorage.
      return true;
    }
  }

  /** As in the web SDK, and signs in again if the app started offline. */
  override async getValidAccessToken(): Promise<string | null> {
    await this.ready;
    if (!this.isAuthenticated()) await this.reconnect();
    return super.getValidAccessToken();
  }

  /** Resolves once the phone has stored everything so far. */
  saved(): Promise<void> {
    return this.storage.saved();
  }

  private async lastUser(): Promise<SentinelAuthUser | null> {
    try {
      const stored = await this.storage.getItem(USER_KEY);
      if (!stored) return null;
      const { scope, user } = JSON.parse(stored) as {
        scope: string;
        user: SentinelAuthUser;
      };
      return scope === this.scope ? user : null;
    } catch {
      return null;
    }
  }
}

/**
 * What the risk check knows this phone by: a random id made on first use, not
 * a hardware or advertising id. Signing in must never fail because of it.
 */
async function deviceId(storage: SecureStorage): Promise<string | null> {
  try {
    const stored = await storage.getItem(DEVICE_KEY);
    if (stored) return stored;
    const id = `app_${randomUUID()}`;
    await storage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return null;
  }
}
