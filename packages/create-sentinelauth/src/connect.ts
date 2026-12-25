import type { App, Io } from "./cli";
import { Stop } from "./project";

/**
 * Asks the API whether this key works from this address, the way the finished
 * app will. Returns where the backend finds the keys to check tokens with.
 */
export async function checkKey(
  { api, key, sdkVersion }: Omit<App, "jwksUrl">,
  origin: string,
  io: Io
): Promise<string> {
  for (;;) {
    let status: number;
    let body: {
      data?: { jwksUrl?: unknown };
      error?: { code?: string; message?: string };
    };
    try {
      const res = await io.fetch(
        `${api}/api/auth/providers?sdk=${sdkVersion}`,
        {
          headers: { Authorization: `Bearer ${key}`, Origin: origin },
          signal: AbortSignal.timeout(15_000),
        }
      );
      status = res.status;
      body = (await res.json()) as typeof body;
    } catch {
      throw new Stop(
        `Couldn't reach ${api}. Check your connection and try again. Nothing was changed.`
      );
    }

    const { jwksUrl } = body.data ?? {};
    // It goes into .env.local, so nothing that could start another line.
    if (typeof jwksUrl === "string" && /^https?:\/\/\S+$/.test(jwksUrl)) {
      return jwksUrl;
    }
    if (body.error?.code === "ORIGIN_NOT_ALLOWED") {
      const what = `Your app will run on ${origin} while you develop, and that address isn't allowed yet.\nAdd it under Allowed origins: https://dashboard.sentinelauth.org/app/settings`;
      if (!io.ask) throw new Stop(`${what}\nThen run this again.`);
      io.print(what);
      await io.ask("Press Enter when you've added it. ");
      continue;
    }
    if (status === 401) {
      throw new Stop(
        "This publishable key doesn't work. Copy it again from API keys in the dashboard:\nhttps://dashboard.sentinelauth.org/app/api-keys"
      );
    }
    throw new Stop(
      `${api} answered: ${body.error?.message ?? `an unexpected reply (${status})`}\nNothing was changed.`
    );
  }
}
