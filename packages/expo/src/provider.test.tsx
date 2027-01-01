import { act, cleanup, render, screen } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { AppState, Text, type AppStateStatus } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SentinelAuthClient,
  SentinelAuthProvider,
  SignedIn,
  SignedOut,
  useAuth,
  useSentinelAuth,
} from "./index.js";
import {
  API_URL,
  KEY,
  phone,
  Refusal,
  server,
  signedIn,
} from "./testing/phone.js";

const REFRESH = "/api/auth/refresh";
let api: ReturnType<typeof server>;
/** What the hooks gave last. */
let auth: ReturnType<typeof useAuth>;
let sdk: SentinelAuthClient;
let comeToFront: () => Promise<void>;

function State() {
  const currentAuth = useAuth();
  const currentSdk = useSentinelAuth();
  useLayoutEffect(() => {
    auth = currentAuth;
    sdk = currentSdk;
  });
  const { status, user } = currentAuth;
  return <Text>{`${status}:${user?.email ?? "nobody"}`}</Text>;
}
const open = () =>
  render(
    <SentinelAuthProvider apiUrl={API_URL} publishableKey={KEY}>
      <State />
      <SignedIn>
        <Text>the game</Text>
      </SignedIn>
      <SignedOut>
        <Text>the sign-in screen</Text>
      </SignedOut>
    </SentinelAuthProvider>
  );
/** A session from an earlier start of the app. */
async function signInBefore() {
  const client = new SentinelAuthClient({
    apiUrl: API_URL,
    publishableKey: KEY,
  });
  await client.login("player@example.com", "password");
  await client.saved();
}

beforeEach(() => {
  api = server({
    "/api/auth/login": signedIn(1),
    "/api/auth/logout": { message: "bye" },
    [REFRESH]: signedIn(2),
  });
  const listeners = new Set<(state: AppStateStatus) => void>();
  vi.spyOn(AppState, "addEventListener").mockImplementation(
    (_type, listener) => {
      listeners.add(listener as never);
      return { remove: () => listeners.delete(listener as never) } as never;
    }
  );
  comeToFront = async () => {
    await act(async () => listeners.forEach((listener) => listener("active")));
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function openOffline() {
  await signInBefore();
  api.lose(REFRESH);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  open();
  await act(() => vi.advanceTimersByTimeAsync(5_000));
}

it("starts loading, shows neither side, then the signed-out one", async () => {
  open();
  screen.getByText("loading:nobody");
  expect(screen.queryByText("the game")).toBeNull();
  expect(screen.queryByText("the sign-in screen")).toBeNull();
  await screen.findByText("the sign-in screen");
  expect(auth).toMatchObject({ isLoaded: true, isSignedIn: false });
});

it("restores a session, and follows signing out and in", async () => {
  await signInBefore();
  open();
  await screen.findByText("authenticated:player@example.com");
  screen.getByText("the game");

  await act(() => auth.signOut());
  await screen.findByText("unauthenticated:nobody");

  await act(() => sdk.login("player@example.com", "password"));
  await screen.findByText("the game");
  expect(await auth.getToken()).toBe(sdk.getAccessToken());
});

it("signs out on the phone even when the server can't be told", async () => {
  await signInBefore();
  open();
  await screen.findByText("the game");
  api.lose("/api/auth/logout");
  await act(() => auth.signOut());
  await screen.findByText("the sign-in screen");
  await sdk.saved();
  expect([...phone.keychain.values()].join()).not.toContain("refresh-");
});

describe("offline", () => {
  it("is its own state: neither signed in nor signed out", async () => {
    await openOffline();
    await screen.findByText("offline:player@example.com");
    expect(screen.queryByText("the game")).toBeNull();
    expect(screen.queryByText("the sign-in screen")).toBeNull();
    expect(auth).toMatchObject({ isLoaded: true, isSignedIn: false });
  });

  it("ends when the app comes to the front again", async () => {
    await openOffline();
    api.answer(REFRESH, signedIn(2));
    await comeToFront();
    await screen.findByText("the game");
  });

  it("ends when the app asks for a token", async () => {
    await openOffline();
    api.answer(REFRESH, signedIn(2));
    await act(() => auth.getToken());
    await screen.findByText("the game");
  });

  it("ends signed out when the session is over", async () => {
    await openOffline();
    api.answer(REFRESH, new Refusal(401, "REFRESH_TOKEN_INVALID", "No"));
    await comeToFront();
    await screen.findByText("the sign-in screen");
  });

  it("can be left by signing out", async () => {
    await openOffline();
    api.lose("/api/auth/logout");
    await act(() => auth.signOut());
    await screen.findByText("the sign-in screen");
  });
});

it("doesn't ask the server each time the app comes to the front", async () => {
  await signInBefore();
  open();
  await screen.findByText("the game");
  const before = api.sent.length;
  await comeToFront();
  expect(api.sent).toHaveLength(before);
});

it("says when the provider is missing", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(() => render(<State />)).toThrow("<SentinelAuthProvider>");
});

it("follows the session in StrictMode too", async () => {
  await signInBefore();
  render(
    <SentinelAuthProvider apiUrl={API_URL} publishableKey={KEY}>
      <State />
    </SentinelAuthProvider>,
    { reactStrictMode: true }
  );
  await screen.findByText("authenticated:player@example.com");
});
