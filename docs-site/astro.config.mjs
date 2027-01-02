import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import openapi, { openAPISidebarGroups } from "starlight-openapi";

const group = (label, items) => ({ label, items });

export default defineConfig({
  site: "https://docs.sentinelauth.org",
  devToolbar: { enabled: false },
  // The Markdown engine is a native module, which can't be bundled. Both are in
  // package.json so that the build finds them: satteri in Starlight's version,
  // the other one for the API reference.
  vite: {
    environments: {
      prerender: {
        resolve: { external: ["satteri", "@astrojs/markdown-satteri"] },
      },
    },
  },
  integrations: [
    starlight({
      title: "SentinelAuth Docs",
      logo: {
        dark: "./src/assets/sentinelauth-logo-dark.svg",
        light: "./src/assets/sentinelauth-logo-light.svg",
        replacesTitle: true,
      },
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/ar106000a/SentinelAuth",
        },
      ],
      customCss: ["./src/styles/brand.css"],
      components: { Footer: "./src/components/Footer.astro" },
      plugins: [
        openapi([
          {
            base: "api",
            schema: "../api/openapi.json",
            sidebar: { label: "Server API", collapsed: false },
          },
        ]),
      ],
      sidebar: [
        group("Start here", [
          { label: "Overview", link: "/" },
          "quickstart",
          "how-it-works",
        ]),
        group("Your app", [
          "app/react",
          "app/nextjs",
          "app/javascript",
          "app/expo",
          "app/styling",
        ]),
        group("Your backend", [
          "backend/verify-tokens",
          "backend/node",
          "backend/python",
          "backend/spring-boot",
          "backend/aspnet-core",
          "backend/users",
        ]),
        group("Guides", [
          "guides/webhooks",
          "guides/risk-check",
          "guides/edge-cases",
          "guides/google",
          "guides/two-factor",
          "guides/passwords-and-sessions",
          "guides/bot-check",
          "guides/custom-domain",
        ]),
        group("Reference", [
          "reference/tokens",
          "reference/errors",
          "reference/limits",
        ]),
        ...openAPISidebarGroups,
      ],
    }),
  ],
});
