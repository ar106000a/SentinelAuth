import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import {
  cookieCapable,
  effectiveMode,
  shouldBumpTransportVersion,
  extractRequestHost,
  computeTransportContext,
  isSameSiteOrigin,
  resolveRefreshMatrix,
  buildHostUrl,
} from "../lib/transport";
import { transportContext } from "../middleware/transport-context";
import type { DomainStatus, TokenTransportChoice } from "../db/schema/tenants";

describe("effectiveMode & cookieCapable truth table", () => {
  const statuses: DomainStatus[] = [
    "none",
    "pending",
    "verified",
    "active",
    "degraded",
  ];
  const choices: Array<TokenTransportChoice | undefined> = [
    undefined,
    "body",
    "cookie",
  ];

  for (const domainStatus of statuses) {
    for (const tokenTransport of choices) {
      it(`choice=${String(tokenTransport)}, domainStatus=${domainStatus}, devSkip=false`, () => {
        const tenant = {
          customDomain: domainStatus === "none" ? null : "auth.acme.com",
          domainStatus,
          settings: { tokenTransport },
        };

        const expectedCapable = domainStatus === "active";
        expect(cookieCapable(tenant, false)).toBe(expectedCapable);

        const expectedMode: TokenTransportChoice =
          tokenTransport === "cookie" && expectedCapable ? "cookie" : "body";
        expect(effectiveMode(tenant, false)).toBe(expectedMode);
      });
    }
  }

  it("allows cookie when DEV_SKIP_DOMAIN_CHECKS=true and customDomain is set", () => {
    expect(
      effectiveMode(
        {
          customDomain: "auth.sentinel.test",
          domainStatus: "pending",
          settings: { tokenTransport: "cookie" },
        },
        true
      )
    ).toBe("cookie");
  });

  it("stays body when DEV_SKIP_DOMAIN_CHECKS=true but customDomain is null or empty", () => {
    expect(
      effectiveMode(
        {
          customDomain: null,
          domainStatus: "none",
          settings: { tokenTransport: "cookie" },
        },
        true
      )
    ).toBe("body");

    expect(
      effectiveMode(
        {
          customDomain: "",
          domainStatus: "none",
          settings: { tokenTransport: "cookie" },
        },
        true
      )
    ).toBe("body");

    expect(
      computeTransportContext(
        {
          customDomain: "",
          domainStatus: "active",
          transportVersion: 1,
          settings: { tokenTransport: "cookie" },
        },
        {}
      ).hostMatch
    ).toBe(false);
  });
});

describe("shouldBumpTransportVersion truth table", () => {
  it("does not bump when choice defaults from undefined to body", () => {
    expect(
      shouldBumpTransportVersion(
        { tokenTransport: undefined, customDomain: null, domainStatus: "none" },
        { tokenTransport: "body", customDomain: null, domainStatus: "none" }
      )
    ).toBe(false);
  });

  it("bumps when choice switches between body and cookie", () => {
    expect(
      shouldBumpTransportVersion(
        {
          tokenTransport: "body",
          customDomain: "auth.acme.com",
          domainStatus: "active",
        },
        {
          tokenTransport: "cookie",
          customDomain: "auth.acme.com",
          domainStatus: "active",
        }
      )
    ).toBe(true);

    expect(
      shouldBumpTransportVersion(
        {
          tokenTransport: "cookie",
          customDomain: "auth.acme.com",
          domainStatus: "active",
        },
        {
          tokenTransport: "body",
          customDomain: "auth.acme.com",
          domainStatus: "active",
        }
      )
    ).toBe(true);
  });

  it("bumps when customDomain changes", () => {
    expect(
      shouldBumpTransportVersion(
        { tokenTransport: "body", customDomain: null, domainStatus: "none" },
        {
          tokenTransport: "body",
          customDomain: "auth.acme.com",
          domainStatus: "pending",
        }
      )
    ).toBe(true);
  });

  it("does not bump for none <-> pending <-> verified transitions", () => {
    const pairs: Array<[DomainStatus, DomainStatus]> = [
      ["none", "pending"],
      ["pending", "verified"],
      ["verified", "pending"],
    ];
    for (const [from, to] of pairs) {
      expect(
        shouldBumpTransportVersion(
          {
            tokenTransport: "body",
            customDomain: "auth.acme.com",
            domainStatus: from,
          },
          {
            tokenTransport: "body",
            customDomain: "auth.acme.com",
            domainStatus: to,
          }
        )
      ).toBe(false);
    }
  });

  it("bumps when domainStatus enters or leaves active or degraded", () => {
    const pairs: Array<[DomainStatus, DomainStatus]> = [
      ["verified", "active"],
      ["active", "degraded"],
      ["degraded", "active"],
      ["active", "none"],
      ["degraded", "none"],
    ];
    for (const [from, to] of pairs) {
      expect(
        shouldBumpTransportVersion(
          {
            tokenTransport: "cookie",
            customDomain: "auth.acme.com",
            domainStatus: from,
          },
          {
            tokenTransport: "cookie",
            customDomain: "auth.acme.com",
            domainStatus: to,
          }
        )
      ).toBe(true);
    }
  });
});

describe("extractRequestHost & computeTransportContext", () => {
  it("builds an absolute hostUrl with the configured development port", () => {
    const hostUrl = buildHostUrl(
      { customDomain: "auth.sentinel.test", domainStatus: "active" },
      undefined,
      { devSkipDomainChecks: true, devHostPort: 3002 }
    );

    expect(hostUrl).toBe("http://auth.sentinel.test:3002");
    expect(new URL(hostUrl!).pathname).toBe("/");
  });

  it("strips port and lowercases Host when no edge secret is set", () => {
    expect(
      extractRequestHost(
        {
          host: "Auth.Acme.COM:8443",
          xForwardedHost: "evil.example.com",
          xEdgeSecret: "some-secret",
        },
        undefined
      )
    ).toBe("auth.acme.com");
  });

  it("ignores X-Forwarded-Host when X-Edge-Secret does not match", () => {
    expect(
      extractRequestHost(
        {
          host: "api.sentinel.local:3000",
          xForwardedHost: "auth.acme.com",
          xEdgeSecret: "wrong-secret",
        },
        "correct-secret"
      )
    ).toBe("api.sentinel.local");
  });

  it("uses X-Forwarded-Host when X-Edge-Secret matches EDGE_SHARED_SECRET", () => {
    expect(
      extractRequestHost(
        {
          host: "internal-origin:3000",
          xForwardedHost: "Auth.Acme.com:443",
          xEdgeSecret: "correct-secret",
        },
        "correct-secret"
      )
    ).toBe("auth.acme.com");
  });

  it("computes hostMatch and cookieAllowed accurately", () => {
    const activeCookieTenant = {
      customDomain: "auth.acme.com",
      domainStatus: "active" as const,
      transportVersion: 3,
      settings: { tokenTransport: "cookie" as const },
    };

    expect(
      computeTransportContext(activeCookieTenant, { host: "auth.acme.com" })
    ).toEqual({
      requestHost: "auth.acme.com",
      hostMatch: true,
      mode: "cookie",
      cookieAllowed: true,
      customDomain: "auth.acme.com",
      domainStatus: "active",
      transportVersion: 3,
    });

    expect(
      computeTransportContext(activeCookieTenant, { host: "api.sentinel.dev" })
    ).toEqual({
      requestHost: "api.sentinel.dev",
      hostMatch: false,
      mode: "cookie",
      cookieAllowed: false,
      customDomain: "auth.acme.com",
      domainStatus: "active",
      transportVersion: 3,
    });
  });

  it("transportContext middleware populates c.get('transportContext')", async () => {
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("tenantTransportMeta", {
        customDomain: "auth.acme.com",
        domainStatus: "active",
        transportVersion: 2,
        settings: { tokenTransport: "cookie" },
      });
      await next();
    });
    app.use("*", transportContext);
    app.get("/test", (c) => c.json(c.get("transportContext")));

    const res = await app.request("/test", {
      headers: { Host: "auth.acme.com" },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      requestHost: "auth.acme.com",
      hostMatch: true,
      mode: "cookie",
      cookieAllowed: true,
      customDomain: "auth.acme.com",
      domainStatus: "active",
      transportVersion: 2,
    });
  });
});

describe("isSameSiteOrigin & resolveRefreshMatrix", () => {
  it("matches .test subdomains (app.sentinel.test vs auth.sentinel.test) and standard domains", () => {
    expect(
      isSameSiteOrigin("https://app.sentinel.test", "auth.sentinel.test")
    ).toBe(true);
    expect(
      isSameSiteOrigin("http://app.sentinel.test:3002", "auth.sentinel.test")
    ).toBe(true);
    expect(isSameSiteOrigin("https://app.acme.com", "auth.acme.com")).toBe(
      true
    );
  });

  it("treats distinct private-suffix subdomains (a.vercel.app vs b.vercel.app) as cross-site", () => {
    expect(isSameSiteOrigin("https://a.vercel.app", "b.vercel.app")).toBe(
      false
    );
  });

  it("Row 6: cookie input in body mode delivers body-only off tenant host, both on tenant host", () => {
    expect(resolveRefreshMatrix("cookie", "body", false)).toEqual({
      responseCarrier: "body",
      migration: "none",
    });
    expect(resolveRefreshMatrix("cookie", "body", true)).toEqual({
      responseCarrier: "both",
      migration: "pending",
    });
  });
});
