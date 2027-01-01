import { afterEach, vi } from "vitest";
import { phone } from "./phone.js";

vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "when-unlocked-this-device-only",
  getItemAsync: async (key: string) => {
    if (phone.unreadable) throw new Error("User interaction is not allowed.");
    return phone.keychain.get(key) ?? null;
  },
  setItemAsync: async (key: string, value: string, options?: object) => {
    if (!/^[\w.-]+$/.test(key)) throw new Error(`Invalid key: ${key}`);
    if (phone.unwritable) throw new Error("Keystore failed");
    phone.keychain.set(key, value);
    phone.writeOptions.push(options);
  },
  deleteItemAsync: async (key: string) => void phone.keychain.delete(key),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-constants", () => ({
  default: {
    get expoConfig() {
      return phone.config;
    },
  },
}));

afterEach(() => phone.reset());
