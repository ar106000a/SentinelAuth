import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import {
  SessionManager,
  InMemoryStorage,
  computeMetaKey,
  computeStorageKey,
} from "./session-manager.js";
import type { HttpClient } from "./client.js";

const API_URL = "https://api.example.com";
const API_KEY = "test-key";

function createMockHttp(mockPost: ReturnType<typeof vi.fn>): HttpClient {
  return {
    post: mockPost,
    postWithTarget: mockPost,
    get: vi.fn(),
    getApiUrl: () => API_URL,
  } as unknown as HttpClient;
}

function createSeededStorage(mode: "body" | "cookie" = "body") {
  const storage = new InMemoryStorage();
  if (mode === "body") {
    storage.setItem(computeStorageKey(API_URL, API_KEY), "rt-seed");
  } else {
    storage.setItem(
      computeMetaKey(API_URL, API_KEY),
      JSON.stringify({
        marker: "cookie",
        hostUrl: "https://auth.acme.com",
        version: 1,
        preferHost: true,
        failedAt: null,
        failedVersion: null,
      })
    );
  }
  return storage;
}

describe("SessionManager", () => {
  let onSessionExpired: Mock<() => void>;

  beforeEach(() => {
    onSessionExpired = vi.fn();
  });

  it("stores and returns the access token", () => {
    const sm = new SessionManager(createMockHttp(vi.fn()), onSessionExpired);
    sm.setAccessToken("abc123");
    expect(sm.getAccessToken()).toBe("abc123");
  });

  it("clearSession wipes the token", async () => {
    const sm = new SessionManager(createMockHttp(vi.fn()), onSessionExpired);
    sm.setAccessToken("abc123");
    await sm.clearSession();
    expect(sm.getAccessToken()).toBeNull();
  });

  it("five concurrent refreshIfNeeded() calls trigger exactly one HTTP request", async () => {
    let resolvePost!: (v: unknown) => void;
    const pending = new Promise((resolve) => {
      resolvePost = resolve;
    });
    const mockPost = vi
      .fn()
      .mockResolvedValueOnce({ accessToken: "startup-token" })
      .mockReturnValueOnce(pending);
    const sm = new SessionManager(createMockHttp(mockPost), {
      apiUrl: API_URL,
      apiKey: API_KEY,
      storage: createSeededStorage("cookie"),
      onSessionExpired,
    });
    await sm.ready;
    mockPost.mockClear();

    const calls = [
      sm.refreshIfNeeded(),
      sm.refreshIfNeeded(),
      sm.refreshIfNeeded(),
      sm.refreshIfNeeded(),
      sm.refreshIfNeeded(),
    ];

    // Wait a microtask so the first refreshIfNeeded enters mockPost
    await new Promise((r) => setTimeout(r, 0));
    resolvePost({ accessToken: "new-token" });
    const results = await Promise.all(calls);

    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(results.every((t) => t === "new-token")).toBe(true);
  });

  it("a refresh call AFTER a prior one has completed triggers a NEW request, not the stale cached one", async () => {
    const mockPost = vi
      .fn()
      .mockResolvedValueOnce({ accessToken: "token-1" })
      .mockResolvedValueOnce({ accessToken: "token-2" });
    const sm = new SessionManager(createMockHttp(mockPost), {
      apiUrl: API_URL,
      apiKey: API_KEY,
      storage: createSeededStorage("cookie"),
      onSessionExpired,
    });
    await sm.ready;

    const second = await sm.refreshIfNeeded();

    expect(mockPost).toHaveBeenCalledTimes(2);
    expect(second).toBe("token-2");
  });

  it("updates the stored access token on successful refresh", async () => {
    const mockPost = vi.fn().mockResolvedValue({ accessToken: "fresh-token" });
    const sm = new SessionManager(createMockHttp(mockPost), {
      apiUrl: API_URL,
      apiKey: API_KEY,
      storage: createSeededStorage("cookie"),
      onSessionExpired,
    });

    await sm.refreshIfNeeded();

    expect(sm.getAccessToken()).toBe("fresh-token");
  });

  it("preserves the token and does not expire the session on a transient refresh error", async () => {
    const mockPost = vi
      .fn()
      .mockRejectedValue(new Error("Network unavailable"));
    const sm = new SessionManager(createMockHttp(mockPost), {
      apiUrl: API_URL,
      apiKey: API_KEY,
      storage: createSeededStorage("cookie"),
      onSessionExpired,
    });
    await sm.ready;
    onSessionExpired.mockClear();
    sm.setAccessToken("stale-token");

    await expect(sm.refreshIfNeeded()).rejects.toThrow();

    expect(sm.getAccessToken()).toBe("stale-token");
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it("calls POST /api/auth/refresh with empty body when marker is cookie", async () => {
    const mockPost = vi.fn().mockResolvedValue({ accessToken: "t" });
    const sm = new SessionManager(createMockHttp(mockPost), {
      apiUrl: API_URL,
      apiKey: API_KEY,
      storage: createSeededStorage("cookie"),
      onSessionExpired,
    });
    await sm.ready;

    expect(mockPost).toHaveBeenCalledWith(
      { baseUrl: "https://auth.acme.com", credentials: "include" },
      "/api/auth/refresh",
      {}
    );
  });
});
