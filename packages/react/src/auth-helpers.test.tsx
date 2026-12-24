import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { SentinelAuthProvider } from "./SentinelAuthProvider.js";
import { useAuth } from "./useAuth.js";
import { RequireAuth, SignedIn, SignedOut } from "./guards.js";
import { appearanceToStyle } from "./appearance.js";
import { SentinelAuthLoginFlow } from "./SentinelAuthLoginFlow.js";

type Listener = (d: { user: unknown }) => void;
const state = vi.hoisted(() => ({
  user: null as null | { id: string; email: string },
  listeners: new Set<(d: { user: unknown }) => void>(),
}));

vi.mock("@sentinelauth/sdk", () => {
  const mockInstance = {
    ready: Promise.resolve(),
    getUser: vi.fn(() => state.user),
    getValidAccessToken: vi.fn(async () => (state.user ? "token" : null)),
    onAuthChange: vi.fn((l: Listener) => {
      state.listeners.add(l);
      return () => state.listeners.delete(l);
    }),
    logout: vi.fn(async () => {
      state.user = null;
      state.listeners.forEach((l) => l({ user: null }));
      return { message: "ok" };
    }),
  };
  return {
    SentinelAuth: vi.fn(function () {
      return mockInstance;
    }),
  };
});

vi.mock("@sentinelauth/sdk/components", () => {
  if (!customElements.get("sentinel-auth-flow")) {
    class FakeFlow extends HTMLElement {
      setSdk() {}
    }
    customElements.define("sentinel-auth-flow", FakeFlow);
  }
  return {};
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <SentinelAuthProvider apiUrl="https://api.example.com" apiKey="key">
    {children}
  </SentinelAuthProvider>
);

function signIn() {
  state.user = { id: "u1", email: "a@b.co" };
  state.listeners.forEach((l) => l({ user: state.user }));
}

describe("useAuth and guards", () => {
  beforeEach(() => {
    state.user = null;
    state.listeners.clear();
  });

  it("starts loading, settles to signed out, then follows sign-in and sign-out", async () => {
    const { result } = renderHook(() => useAuth(), { wrapper });
    expect(result.current.isLoaded).toBe(false);
    await waitFor(() => expect(result.current.status).toBe("unauthenticated"));

    await act(async () => signIn());
    await waitFor(() => expect(result.current.isSignedIn).toBe(true));
    expect(result.current.user?.email).toBe("a@b.co");
    expect(await result.current.getToken()).toBe("token");

    await act(async () => result.current.signOut());
    await waitFor(() => expect(result.current.isSignedIn).toBe(false));
  });

  it("SignedIn / SignedOut render by session state", async () => {
    const { queryByText } = render(
      <>
        <SignedIn>in</SignedIn>
        <SignedOut>out</SignedOut>
      </>,
      { wrapper }
    );
    await waitFor(() => expect(queryByText("out")).toBeTruthy());
    expect(queryByText("in")).toBeNull();
    await act(async () => signIn());
    await waitFor(() => expect(queryByText("in")).toBeTruthy());
    expect(queryByText("out")).toBeNull();
  });

  it("RequireAuth shows the fallback, then calls onUnauthenticated once when signed out", async () => {
    const onUnauthenticated = vi.fn();
    const { queryByText, rerender } = render(
      <RequireAuth
        fallback={<p>loading</p>}
        onUnauthenticated={onUnauthenticated}
      >
        <p>secret</p>
      </RequireAuth>,
      { wrapper }
    );
    expect(queryByText("loading")).toBeTruthy();
    await waitFor(() => expect(onUnauthenticated).toHaveBeenCalledTimes(1));
    // A new inline callback on re-render must not trigger another redirect.
    rerender(
      <RequireAuth
        fallback={<p>loading</p>}
        onUnauthenticated={() => onUnauthenticated()}
      >
        <p>secret</p>
      </RequireAuth>
    );
    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
    expect(queryByText("secret")).toBeNull();
  });

  it("RequireAuth renders children for a signed-in user", async () => {
    state.user = { id: "u1", email: "a@b.co" };
    const { findByText } = render(
      <RequireAuth onUnauthenticated={() => {}}>
        <p>secret</p>
      </RequireAuth>,
      { wrapper }
    );
    expect(await findByText("secret")).toBeTruthy();
  });
});

describe("appearance and component props", () => {
  it("maps appearance variables to --sentinel-* custom properties", () => {
    expect(
      appearanceToStyle({
        variables: {
          primaryColor: "#0f766e",
          borderRadius: "10px",
          padding: "",
        },
      })
    ).toEqual({
      "--sentinel-primary-color": "#0f766e",
      "--sentinel-border-radius": "10px",
    });
  });

  it("applies appearance, className and onForgotPassword to the login flow", async () => {
    const onForgotPassword = vi.fn();
    const { container } = render(
      <SentinelAuthLoginFlow
        className="my-form"
        appearance={{ variables: { primaryColor: "rebeccapurple" } }}
        onForgotPassword={onForgotPassword}
      />,
      { wrapper }
    );
    const el = await waitFor(() => {
      const found = container.querySelector(
        "sentinel-auth-flow"
      ) as HTMLElement | null;
      expect(found).toBeTruthy();
      return found!;
    });
    expect(el.getAttribute("class")).toBe("my-form");
    expect(el.style.getPropertyValue("--sentinel-primary-color")).toBe(
      "rebeccapurple"
    );
    // Let the wrapper's effect attach its listeners before dispatching.
    await act(async () => {});
    el.dispatchEvent(
      new CustomEvent("sentinel-forgot-password-requested", {
        bubbles: true,
        composed: true,
      })
    );
    expect(onForgotPassword).toHaveBeenCalledTimes(1);
  });
});
