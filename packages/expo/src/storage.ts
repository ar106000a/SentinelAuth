import type { StorageAdapter } from "@sentinelauth/sdk/core";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";

const OPTIONS: SecureStore.SecureStoreOptions = {
  // Not copied to another phone by a backup.
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

/**
 * The Keychain (iOS) or Keystore (Android), with a copy in memory: if the phone
 * can't write, the session lasts until the app is closed.
 */
export class SecureStorage implements StorageAdapter {
  private memory = new Map<string, string | null>();
  private writes: Promise<void> = Promise.resolve();

  /**
   * Throws while the app is in the background, where the phone may be locked:
   * what is stored is still good and can be read later. In front it can always
   * be read, unless it is lost, for example after moving to a new phone.
   */
  async getItem(key: string): Promise<string | null> {
    const known = this.memory.get(key);
    if (known !== undefined) return known;
    let value: string | null;
    try {
      value = await SecureStore.getItemAsync(key, OPTIONS);
    } catch (error) {
      if (AppState.currentState !== "active") throw error;
      console.warn("SentinelAuth: stored data can't be read any more.", error);
      return null;
    }
    // Something may have been stored while this was being read.
    if (!this.memory.has(key)) this.memory.set(key, value);
    return this.memory.get(key)!;
  }

  setItem(key: string, value: string): Promise<void> {
    this.memory.set(key, value);
    return this.write(() => SecureStore.setItemAsync(key, value, OPTIONS));
  }

  removeItem(key: string): Promise<void> {
    this.memory.set(key, null);
    return this.write(() => SecureStore.deleteItemAsync(key, OPTIONS));
  }

  /** Resolves once everything so far is written. */
  saved(): Promise<void> {
    return this.writes;
  }

  /** One after the other: a sign-out must not be overtaken by a sign-in. */
  private write(work: () => Promise<void>): Promise<void> {
    this.writes = this.writes.then(work).catch((error: unknown) => {
      console.warn("SentinelAuth: the phone couldn't save the session.", error);
    });
    return this.writes;
  }
}
