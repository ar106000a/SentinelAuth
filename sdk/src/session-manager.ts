import type {
  RefreshResponse,
  TransportConfirmResponse,
  TransportWire,
} from "@sentinelauth/types";
import {
  HttpClient,
  RequestTarget,
  SentinelAuthError,
  StorageAdapter,
} from "./client.js";

const COOLDOWN_MS = 6 * 60 * 60 * 1000;

/**
 * For retryLostRefresh. The server repeats its answer for 10 seconds, so the
 * second try has to be on its way before that.
 */
const FIRST_TRY_MS = 5_000;
const RETRY_AFTER_MS = 1_000;

export const defaultStorageAdapter: StorageAdapter = {
  getItem: (key: string) => {
    try {
      return typeof localStorage !== "undefined"
        ? localStorage.getItem(key)
        : null;
    } catch {
      return null;
    }
  },
  setItem: (key: string, value: string) => {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(key, value);
      }
    } catch {
      /* ignore */
    }
  },
  removeItem: (key: string) => {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem(key);
      }
    } catch {
      /* ignore */
    }
  },
};

/**
 * Pure-JS synchronous SHA-256 implementation to hash apiUrl + apiKey
 * into a deterministic 16-hex-character namespace with no external dependencies.
 */
function sha256Hex16(input: string): string {
  function rightRotate(value: number, amount: number) {
    return (value >>> amount) | (value << (32 - amount));
  }

  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let i: number;
  let j: number;
  let result = "";

  const words: number[] = [];
  const asciiBitLength = input.length * 8;

  const hash: number[] = [];
  const k: number[] = [];
  let primeCounter = 0;

  const isComposite: Record<number, boolean> = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (i = 0; i < 313; i += candidate) {
        isComposite[i] = true;
      }
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  input += "\x80";
  while ((input.length % 64) - 56) input += "\x00";
  for (i = 0; i < input.length; i++) {
    j = input.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  for (j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0, 8);

    for (i = 0; i < 64; i++) {
      const w15 = w[i - 15],
        w2 = w[i - 2];

      const s0 = rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3);
      const s1 = rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10);
      const ch = (hash[4] & hash[5]) ^ (~hash[4] & hash[6]);
      const maj =
        (hash[0] & hash[1]) ^ (hash[0] & hash[2]) ^ (hash[1] & hash[2]);
      const temp1 =
        hash[7] +
        (rightRotate(hash[4], 6) ^
          rightRotate(hash[4], 11) ^
          rightRotate(hash[4], 25)) +
        ch +
        k[i] +
        (w[i] = i < 16 ? w[i] : (w[i - 16] + s0 + w[i - 7] + s1) | 0);
      const temp2 =
        (rightRotate(hash[0], 2) ^
          rightRotate(hash[0], 13) ^
          rightRotate(hash[0], 22)) +
        maj;

      hash[7] = hash[6];
      hash[6] = hash[5];
      hash[5] = hash[4];
      hash[4] = (hash[3] + temp1) | 0;
      hash[3] = hash[2];
      hash[2] = hash[1];
      hash[1] = hash[0];
      hash[0] = (temp1 + temp2) | 0;
    }

    for (i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }

  for (i = 0; i < 8; i++) {
    for (let b = 3; b >= 0; b--) {
      const byte = (hash[i] >> (b * 8)) & 255;
      result += (byte < 16 ? "0" : "") + byte.toString(16);
    }
  }

  return result.slice(0, 16);
}

export function computeStorageKey(apiUrl: string, apiKey: string): string {
  return `sentinel_rt_${sha256Hex16(`${apiUrl}:${apiKey}`)}`;
}

export function computeMetaKey(apiUrl: string, apiKey: string): string {
  return `sentinel_meta_${sha256Hex16(`${apiUrl}:${apiKey}`)}`;
}

/**
 * Validates `hostUrl` per Section 8.7:
 * - Must parse as a URL
 * - Scheme must be https: (http: allowed ONLY if the page itself is http:)
 * - No path, query, fragment, or credentials
 */
export function validateHostUrl(
  raw: string | null | undefined,
  pageProtocol: string | undefined = typeof window !== "undefined"
    ? window.location?.protocol
    : undefined
): string | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === "https:") {
      // always allowed
    } else if (url.protocol === "http:" && pageProtocol === "http:") {
      // http only if the page itself is http
    } else {
      return null;
    }
    if (url.username || url.password || url.search || url.hash) {
      return null;
    }
    if (url.pathname !== "/" && url.pathname !== "") {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export interface TransportMeta {
  marker: "body" | "cookie";
  hostUrl: string | null;
  version: number;
  preferHost: boolean;
  failedAt: number | null;
  failedVersion: number | null;
}

export interface TransportState {
  marker: "body" | "cookie";
  hostUrl: string | null;
  version: number;
  preferHost: boolean;
  lastTransport: TransportWire | null;
}

function defaultMeta(): TransportMeta {
  return {
    marker: "body",
    hostUrl: null,
    version: 0,
    preferHost: false,
    failedAt: null,
    failedVersion: null,
  };
}

export class InMemoryStorage implements StorageAdapter {
  private store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

export interface SessionManagerOptions {
  apiUrl: string;
  apiKey: string;
  storage?: StorageAdapter;
  /** See SentinelAuthPlatform in core.ts. */
  retryLostRefresh?: boolean;
  onSessionExpired: () => void;
  onSignedOut?: () => void;
  onTransportChanged?: (state: TransportState) => void;
  /** Called whenever the in-memory access token changes (sign-in, refresh, sign-out, other tab). */
  onAccessTokenChanged?: (token: string | null) => void;
}

export class SessionManager {
  private accessToken: string | null = null;
  private refreshGeneration = 0;
  private refreshPromise: Promise<string> | null = null;
  private forwardMigrationPromise: Promise<void> | null = null;
  private storage: StorageAdapter;
  private retryLostRefresh = false;
  private apiUrl: string;
  private storageKey: string;
  private metaKey: string;
  private storageHash = "";
  private pointerKey = "";
  private lockKey: string;
  private channelName: string;
  private broadcastChannel: BroadcastChannel | null = null;
  private storageListener: ((e: StorageEvent) => void) | null = null;
  private meta: TransportMeta = defaultMeta();
  private lastTransport: TransportWire | null = null;
  private warnedUnknownCombo = false;
  private warnedMigrationFail = false;
  private onSessionExpired: () => void;
  private onSignedOut: () => void;
  private onTransportChanged: (state: TransportState) => void;
  private onAccessTokenChanged: (token: string | null) => void = () => {};

  readonly ready: Promise<void>;

  constructor(
    private httpClient: HttpClient,
    options: SessionManagerOptions | (() => void)
  ) {
    if (typeof options === "function") {
      this.onSessionExpired = options;
      this.onSignedOut = () => {};
      this.onTransportChanged = () => {};
      this.apiUrl = "";
      this.storage = defaultStorageAdapter;
      this.storageKey = "sentinel_rt_default";
      this.metaKey = "sentinel_meta_default";
      this.lockKey = "sentinel_lock_default";
      this.channelName = "sentinel_channel_default";
      this.ready = Promise.resolve();
    } else {
      this.onSessionExpired = options.onSessionExpired;
      this.onSignedOut = options.onSignedOut ?? (() => {});
      this.onTransportChanged = options.onTransportChanged ?? (() => {});
      this.onAccessTokenChanged = options.onAccessTokenChanged ?? (() => {});
      this.apiUrl = options.apiUrl.replace(/\/$/, "");
      this.storage = options.storage ?? defaultStorageAdapter;
      this.retryLostRefresh = options.retryLostRefresh ?? false;

      const hash = sha256Hex16(`${options.apiUrl}:${options.apiKey}`);
      this.storageHash = hash;
      this.pointerKey = `sentinel_active_${sha256Hex16(options.apiUrl)}`;
      this.storageKey = `sentinel_rt_${hash}`;
      this.metaKey = `sentinel_meta_${hash}`;
      this.lockKey = `sentinel_lock_${hash}`;
      this.channelName = `sentinel_channel_${hash}`;

      this.initBroadcastChannel();
      this.initStorageListener();
      this.ready = this.initStartupRestore();
    }
  }

  private initBroadcastChannel() {
    if (typeof BroadcastChannel !== "undefined") {
      try {
        this.broadcastChannel = new BroadcastChannel(this.channelName);
        this.broadcastChannel.onmessage = (event) => {
          if (
            event.data?.type === "REFRESH_SUCCESS" &&
            typeof event.data.accessToken === "string"
          ) {
            this.writeAccessToken(event.data.accessToken);
            this.refreshGeneration++;
          } else if (event.data?.type === "META_UPDATED" && event.data.meta) {
            this.meta = this.normalizeMeta(
              event.data.meta as Partial<TransportMeta>
            );
            this.onTransportChanged(this.getTransportState());
          } else if (event.data?.type === "SIGNED_OUT") {
            this.writeAccessToken(null);
            this.refreshGeneration++;
            void Promise.resolve(this.storage.removeItem(this.storageKey));
            this.onSignedOut();
          }
        };
      } catch {
        this.broadcastChannel = null;
      }
    }
  }

  private initStorageListener() {
    if (
      typeof window !== "undefined" &&
      typeof window.addEventListener === "function"
    ) {
      this.storageListener = (event: StorageEvent) => {
        if (event.key === this.metaKey || event.key === null) {
          void this.readMetaFromStorage().then((loaded) => {
            this.meta = loaded;
            this.onTransportChanged(this.getTransportState());
          });
        }
      };
      window.addEventListener("storage", this.storageListener);
    }
  }

  private async readMetaFromStorage(): Promise<TransportMeta> {
    try {
      const raw = await this.storage.getItem(this.metaKey);
      if (!raw) return defaultMeta();
      const parsed = JSON.parse(raw) as Partial<TransportMeta>;
      return this.normalizeMeta(parsed);
    } catch {
      return defaultMeta();
    }
  }

  private normalizeMeta(meta: Partial<TransportMeta>): TransportMeta {
    const hostUrl = validateHostUrl(meta.hostUrl ?? null);
    return {
      marker: meta.marker === "cookie" ? "cookie" : "body",
      hostUrl,
      version: typeof meta.version === "number" ? meta.version : 0,
      preferHost: Boolean(meta.preferHost && hostUrl),
      failedAt: typeof meta.failedAt === "number" ? meta.failedAt : null,
      failedVersion:
        typeof meta.failedVersion === "number" ? meta.failedVersion : null,
    };
  }

  private async writeMetaToStorage(next: TransportMeta): Promise<void> {
    const safeNext = this.normalizeMeta(next);
    const changed =
      this.meta.marker !== safeNext.marker ||
      this.meta.hostUrl !== safeNext.hostUrl ||
      this.meta.version !== safeNext.version ||
      this.meta.preferHost !== safeNext.preferHost;
    this.meta = safeNext;
    await this.storage.setItem(this.metaKey, JSON.stringify(safeNext));
    if (changed) {
      if (this.broadcastChannel) {
        try {
          this.broadcastChannel.postMessage({
            type: "META_UPDATED",
            meta: safeNext,
          });
        } catch {
          /* ignore */
        }
      }
      this.onTransportChanged(this.getTransportState());
    }
  }

  private async withCrossTabLock<T>(fn: () => Promise<T>): Promise<T> {
    if (
      typeof navigator !== "undefined" &&
      navigator.locks &&
      typeof navigator.locks.request === "function"
    ) {
      return navigator.locks.request(this.lockKey, fn);
    }
    return fn();
  }

  /**
   * Startup restore (Section 8.3): runs inside the cross-tab lock using the
   * same refresh function as periodic / 401 refresh. Never throws out of `ready`.
   */
  /**
   * Storage names include a hash of the API key, so a new key (switching to
   * the publishable key, or rolling it) would otherwise lose every stored
   * session. A per-apiUrl pointer remembers the last hash in use; when it
   * changes, the stored session moves to the new names.
   */
  private async adoptSessionFromPreviousKey(): Promise<void> {
    if (!this.pointerKey) return;
    const previous = await this.storage.getItem(this.pointerKey);
    if (previous === this.storageHash) return;
    if (previous && /^[0-9a-f]{16}$/.test(previous)) {
      const oldRt = `sentinel_rt_${previous}`;
      const oldMeta = `sentinel_meta_${previous}`;
      if (!(await this.storage.getItem(this.storageKey))) {
        const rt = await this.storage.getItem(oldRt);
        const meta = await this.storage.getItem(oldMeta);
        if (rt) await this.storage.setItem(this.storageKey, rt);
        if (meta) await this.storage.setItem(this.metaKey, meta);
      }
      await this.storage.removeItem(oldRt);
      await this.storage.removeItem(oldMeta);
    }
    await this.storage.setItem(this.pointerKey, this.storageHash);
  }

  private async initStartupRestore(): Promise<void> {
    try {
      await this.withCrossTabLock(async () => {
        await this.adoptSessionFromPreviousKey();
        this.meta = await this.readMetaFromStorage();
        const validHost = validateHostUrl(this.meta.hostUrl);
        if (this.meta.marker === "cookie" && validHost) {
          await this.performRefreshLocked({ throwIfNoToken: false });
          return;
        }
        const storedToken = await this.storage.getItem(this.storageKey);
        if (!storedToken) {
          return;
        }
        await this.performRefreshLocked({ throwIfNoToken: false });
      });
    } catch {
      // Swallowed so sdk.ready always resolves cleanly on startup
    }
  }

  private writeAccessToken(token: string | null): void {
    const changed = this.accessToken !== token;
    this.accessToken = token;
    if (changed) {
      try {
        this.onAccessTokenChanged(token);
      } catch {
        /* listener errors must never break the session */
      }
    }
  }

  setAccessToken(token: string): void {
    this.writeAccessToken(token);
  }

  getAccessToken(): string | null {
    return this.accessToken;
  }

  async getRefreshToken(): Promise<string | null> {
    return this.storage.getItem(this.storageKey);
  }

  getTransportState(): TransportState {
    return {
      marker: this.meta.marker,
      hostUrl: this.meta.hostUrl,
      version: this.meta.version,
      preferHost: this.meta.preferHost,
      lastTransport: this.lastTransport ? { ...this.lastTransport } : null,
    };
  }

  /**
   * Section 8.2: Base URL and credentials for authenticated / refresh / logout calls.
   */
  getRequestTarget(): RequestTarget {
    const validHost = validateHostUrl(this.meta.hostUrl);
    if (this.meta.marker === "cookie" && validHost) {
      return { baseUrl: validHost, credentials: "include" };
    }
    return { baseUrl: this.apiUrl, credentials: "omit" };
  }

  /**
   * Section 8.2: Base URL and credentials for login / MFA verify.
   */
  getLoginTarget(): RequestTarget {
    const validHost = validateHostUrl(this.meta.hostUrl);
    if (this.meta.preferHost && validHost) {
      return { baseUrl: validHost, credentials: "include" };
    }
    return { baseUrl: this.apiUrl, credentials: "omit" };
  }

  async clearPreferHost(): Promise<void> {
    await this.writeMetaToStorage({
      ...this.meta,
      preferHost: false,
    });
  }

  /**
   * Clears in-memory access token and stored refresh token while keeping meta (Section 8.9).
   */
  async clearSession(): Promise<void> {
    this.writeAccessToken(null);
    this.refreshPromise = null;
    try {
      await this.storage.removeItem(this.storageKey);
    } catch {
      /* ignore */
    }
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage({ type: "SIGNED_OUT" });
      } catch {
        /* ignore */
      }
    }
  }

  /**
   * Single-flight guarded refresh with cross-tab coordination (Section 8.8).
   */
  async refreshIfNeeded(): Promise<string> {
    await this.ready;

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    const genBeforeLock = this.refreshGeneration;
    this.refreshPromise = this.withCrossTabLock(async () => {
      // If another tab won the lock and refreshed while we waited, reuse its token.
      if (this.accessToken && this.refreshGeneration !== genBeforeLock) {
        return this.accessToken;
      }
      this.meta = await this.readMetaFromStorage();
      return this.performRefreshLocked({ throwIfNoToken: true });
    });

    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async performRefreshLocked(opts: {
    throwIfNoToken: boolean;
  }): Promise<string> {
    const validHost = validateHostUrl(this.meta.hostUrl);
    const useCookie = this.meta.marker === "cookie" && validHost !== null;

    let storedToken: string | null = null;
    if (!useCookie) {
      storedToken = await this.storage.getItem(this.storageKey);
      if (!storedToken) {
        if (!opts.throwIfNoToken) return "";
        await this.clearSession();
        this.onSessionExpired();
        this.onSignedOut();
        throw new SentinelAuthError(
          "No refresh token found in storage",
          "AUTHENTICATION_ERROR",
          401
        );
      }
    }

    let result: RefreshResponse;
    try {
      if (useCookie) {
        result = await this.httpClient.postWithTarget<RefreshResponse>(
          { baseUrl: validHost!, credentials: "include" },
          "/api/auth/refresh",
          {}
        );
      } else {
        result = await this.refreshWithToken(storedToken!);
      }
    } catch (err) {
      if (
        err instanceof SentinelAuthError &&
        (err.statusCode === 401 || err.statusCode === 403)
      ) {
        await this.clearSession();
        this.onSessionExpired();
        this.onSignedOut();
      }
      throw err;
    }

    this.writeAccessToken(result.accessToken);
    this.refreshGeneration++;

    if (result.transport) {
      await this.reconcileLocked(
        { transport: result.transport, refreshToken: result.refreshToken },
        this.meta.hostUrl
      );
    } else if (result.refreshToken && !useCookie) {
      await this.storage.setItem(this.storageKey, result.refreshToken);
    }

    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage({
          type: "REFRESH_SUCCESS",
          accessToken: this.accessToken,
        });
      } catch {
        /* ignore */
      }
    }

    return this.accessToken ?? result.accessToken;
  }

  private async refreshWithToken(
    refreshToken: string
  ): Promise<RefreshResponse> {
    const ask = (timeLimitMs?: number) =>
      this.httpClient.postWithTarget<RefreshResponse>(
        {
          baseUrl: this.apiUrl,
          credentials: "omit",
          ...(timeLimitMs && { timeLimitMs }),
        },
        "/api/auth/refresh",
        { refreshToken }
      );
    if (!this.retryLostRefresh) return ask();
    try {
      return await ask(FIRST_TRY_MS);
    } catch (error) {
      if (error instanceof SentinelAuthError) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
      return ask();
    }
  }

  /**
   * Public reconcile entry point for login / verifyMfa. Forward migration is
   * scheduled after session state is persisted and runs under the cross-tab lock.
   */
  async reconcile(params: {
    transport?: TransportWire;
    refreshToken?: string;
  }): Promise<void> {
    if (!params.transport) {
      if (params.refreshToken) {
        await this.storage.setItem(this.storageKey, params.refreshToken);
      }
      return;
    }

    const oldHostUrl = this.meta.hostUrl;
    const nextMeta = await this.updateMetaFromTransport(params.transport);

    const { mode, carrier } = params.transport;
    const marker = nextMeta.marker;

    if (mode === "cookie" && carrier === "body" && marker === "body") {
      if (params.refreshToken) {
        await this.storage.setItem(this.storageKey, params.refreshToken);
      }
      if (nextMeta.hostUrl && !this.isCooldownActive(nextMeta)) {
        this.scheduleForwardMigration();
      }
      return;
    }

    await this.reconcileNonForwardLocked(
      { transport: params.transport, refreshToken: params.refreshToken },
      nextMeta,
      oldHostUrl
    );
  }

  private async reconcileLocked(
    params: { transport: TransportWire; refreshToken?: string },
    oldHostUrl: string | null
  ): Promise<void> {
    const nextMeta = await this.updateMetaFromTransport(params.transport);
    const { mode, carrier } = params.transport;
    const marker = nextMeta.marker;

    if (mode === "cookie" && carrier === "body" && marker === "body") {
      if (params.refreshToken) {
        await this.storage.setItem(this.storageKey, params.refreshToken);
      }
      if (nextMeta.hostUrl && !this.isCooldownActive(nextMeta)) {
        await this.runForwardMigrationLocked();
      }
      return;
    }

    await this.reconcileNonForwardLocked(
      { transport: params.transport, refreshToken: params.refreshToken },
      nextMeta,
      oldHostUrl
    );
  }

  private async updateMetaFromTransport(
    transport: TransportWire
  ): Promise<TransportMeta> {
    const validHost = validateHostUrl(transport.hostUrl);
    this.lastTransport = { ...transport, hostUrl: validHost };
    const hostUrl =
      this.meta.marker === "cookie" ? this.meta.hostUrl : validHost;
    const nextMeta: TransportMeta = {
      ...this.meta,
      version: transport.version,
      hostUrl,
      preferHost:
        transport.mode === "cookie" && validateHostUrl(hostUrl) !== null,
    };
    await this.writeMetaToStorage(nextMeta);
    return nextMeta;
  }

  private isCooldownActive(meta: TransportMeta): boolean {
    return (
      meta.failedAt !== null &&
      Date.now() - meta.failedAt < COOLDOWN_MS &&
      meta.version === meta.failedVersion
    );
  }

  private async reconcileNonForwardLocked(
    params: { transport: TransportWire; refreshToken?: string },
    meta: TransportMeta,
    oldHostUrl: string | null
  ): Promise<void> {
    const { mode, carrier } = params.transport;
    const marker = meta.marker;

    // Row 1: body / body / body
    if (mode === "body" && carrier === "body" && marker === "body") {
      if (params.refreshToken) {
        await this.storage.setItem(this.storageKey, params.refreshToken);
      }
      return;
    }

    // Row 2: cookie / cookie / cookie
    if (mode === "cookie" && carrier === "cookie" && marker === "cookie") {
      await this.storage.removeItem(this.storageKey);
      return;
    }

    // Recovery row: cookie / cookie / body -> the host cookie is authoritative.
    if (mode === "cookie" && carrier === "cookie" && marker === "body") {
      await this.storage.removeItem(this.storageKey);
      await this.writeMetaToStorage({ ...this.meta, marker: "cookie" });
      return;
    }

    // Row 4: cookie / both / body -> forward migration step 3 (persist then confirm)
    if (mode === "cookie" && carrier === "both" && marker === "body") {
      if (params.refreshToken) {
        await this.storage.setItem(this.storageKey, params.refreshToken);
      }
      if (meta.hostUrl) {
        await this.confirmForwardMigrationLocked(meta.hostUrl);
      }
      return;
    }

    // Row 5: body / both / cookie -> reverse migration step 2 (persist then confirm)
    if (mode === "body" && carrier === "both" && marker === "cookie") {
      if (params.refreshToken) {
        await this.storage.setItem(this.storageKey, params.refreshToken);
      }
      await this.runReverseMigrationConfirmLocked(oldHostUrl);
      return;
    }

    // Row 6: body / body / cookie -> store token, set marker body, best-effort cookie-clear
    if (mode === "body" && carrier === "body" && marker === "cookie") {
      if (params.refreshToken) {
        await this.storage.setItem(this.storageKey, params.refreshToken);
      }
      await this.writeMetaToStorage({
        ...this.meta,
        marker: "body",
        hostUrl: null,
      });
      this.fireAndForgetCookieClear(oldHostUrl);
      return;
    }

    // Row 7: cookie / body / cookie -> anomaly: store token, set marker body, rely on cooldown
    if (mode === "cookie" && carrier === "body" && marker === "cookie") {
      if (params.refreshToken) {
        await this.storage.setItem(this.storageKey, params.refreshToken);
      }
      await this.writeMetaToStorage({ ...this.meta, marker: "body" });
      return;
    }

    // Any other combination
    if (!this.warnedUnknownCombo) {
      this.warnedUnknownCombo = true;
      console.warn(
        `SentinelAuth: unexpected transport combination mode=${mode} carrier=${carrier} marker=${marker}`
      );
    }
  }

  private scheduleForwardMigration(): void {
    if (this.forwardMigrationPromise) return;

    this.forwardMigrationPromise = this.withCrossTabLock(async () => {
      this.meta = await this.readMetaFromStorage();
      if (this.meta.marker === "cookie") return;
      await this.runForwardMigrationLocked();
    })
      .catch((error: unknown) => {
        console.warn(
          "SentinelAuth: could not start forward transport migration.",
          error
        );
      })
      .finally(() => {
        this.forwardMigrationPromise = null;
      });
  }

  /**
   * Section 8.5 Forward migration (body -> cookie), executed inside the cross-tab lock.
   */
  private async runForwardMigrationLocked(): Promise<void> {
    const validHost = validateHostUrl(this.meta.hostUrl);
    if (!validHost || this.isCooldownActive(this.meta)) return;

    const storedToken = await this.storage.getItem(this.storageKey);
    if (!storedToken) return;

    try {
      const refreshRes = await this.httpClient.postWithTarget<RefreshResponse>(
        { baseUrl: validHost, credentials: "include" },
        "/api/auth/refresh",
        { refreshToken: storedToken }
      );

      // Step 3: Persist the new refresh token to storage IMMEDIATELY before confirm.
      if (refreshRes.refreshToken) {
        await this.storage.setItem(this.storageKey, refreshRes.refreshToken);
      }
      this.writeAccessToken(refreshRes.accessToken);
      this.refreshGeneration++;

      await this.confirmForwardMigrationLocked(validHost);
    } catch {
      await this.recordForwardMigrationFailure();
    }
  }

  private async confirmForwardMigrationLocked(
    validHost: string
  ): Promise<void> {
    try {
      const confirmRes =
        await this.httpClient.postWithTarget<TransportConfirmResponse>(
          { baseUrl: validHost, credentials: "include" },
          "/api/auth/transport-confirm",
          {}
        );

      if (confirmRes.transport?.migration === "successful") {
        await this.storage.removeItem(this.storageKey);
        await this.writeMetaToStorage({
          ...this.meta,
          marker: "cookie",
          hostUrl: validHost,
          failedAt: null,
          failedVersion: null,
        });
        return;
      }
      await this.recordForwardMigrationFailure();
    } catch {
      await this.recordForwardMigrationFailure();
    }
  }

  private async recordForwardMigrationFailure(): Promise<void> {
    await this.writeMetaToStorage({
      ...this.meta,
      marker: "body",
      failedAt: Date.now(),
      failedVersion: this.meta.version,
    });
    if (!this.warnedMigrationFail) {
      this.warnedMigrationFail = true;
      console.warn(
        "SentinelAuth: forward migration to cookie transport failed; staying in body mode."
      );
    }
  }

  /**
   * Section 8.6 Reverse migration (cookie -> body), steps 2-4.
   * Token from step 1 is already persisted before calling this.
   */
  private async runReverseMigrationConfirmLocked(
    oldHostUrl: string | null
  ): Promise<void> {
    const storedToken = await this.storage.getItem(this.storageKey);
    if (!storedToken) return;

    try {
      const confirmRes =
        await this.httpClient.postWithTarget<TransportConfirmResponse>(
          { baseUrl: this.apiUrl, credentials: "omit" },
          "/api/auth/transport-confirm",
          { refreshToken: storedToken }
        );

      if (confirmRes.transport?.migration === "successful") {
        await this.writeMetaToStorage({
          ...this.meta,
          marker: "body",
          hostUrl: null,
        });
        this.fireAndForgetCookieClear(oldHostUrl);
      }
      // On anything else: keep marker 'cookie' and retry at the next refresh.
    } catch {
      // Keep marker 'cookie' and retry at the next refresh.
    }
  }

  private fireAndForgetCookieClear(oldHostUrl: string | null): void {
    const validOldHost = validateHostUrl(oldHostUrl);
    if (!validOldHost) return;
    void this.httpClient
      .postWithTarget(
        { baseUrl: validOldHost, credentials: "include" },
        "/api/auth/cookie-clear",
        {}
      )
      .catch(() => {});
  }

  dispose(): void {
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.close();
      } catch {
        /* ignore */
      }
      this.broadcastChannel = null;
    }
    if (
      this.storageListener &&
      typeof window !== "undefined" &&
      typeof window.removeEventListener === "function"
    ) {
      window.removeEventListener("storage", this.storageListener);
      this.storageListener = null;
    }
  }
}
