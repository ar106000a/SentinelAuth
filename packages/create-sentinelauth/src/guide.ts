/**
 * SENTINELAUTH.md: what is left to do, for the customer's own AI assistant or
 * for the customer. Each project gets only the parts that apply to it.
 */
import { PLAIN_FILES } from "../../../dashboard/lib/quickstart-files";
import type { App, Outcome } from "./cli";
import { PAGES, fitted, providerLayout, source } from "./next-files";
import type { Project } from "./project";

const REPOSITORY = "https://github.com/ar106000a/SentinelAuth";

export function writeGuide(
  project: Project,
  app: App,
  outcome: Outcome
): string {
  const steps =
    project.kind === "next"
      ? nextSteps(project, outcome)
      : project.kind === "react"
        ? reactSteps(project, app)
        : plainSteps(app);
  const numbered = [...steps, ...lastSteps(project)].map(
    ([title, body], i) => `### ${i + 1}. ${title}\n\n${body.trim()}\n`
  );

  return `# Finish adding SentinelAuth

SentinelAuth is a hosted sign-in service. \`npm create sentinelauth\` added what it
could without touching this project's own files. This page is what's left, for an
AI coding assistant or a person. Delete it when everything below is done.

## Rules

- Look at how this project is built first (router, styling, language, where its
  pages live), and write code that fits in.
- Never ask for, use or write a secret key (\`sk_…\`). Nothing here needs it. The
  publishable key (\`pk_…\`) is safe in browser code.
- Ask the person before you remove or replace an existing sign-in, move users,
  change the database, or decide which pages need sign-in.
- Use SentinelAuth's components for passwords and codes. Don't write your own
  forms, and don't store tokens yourself: the SDK does.
- What the browser says about who is signed in is only for display. The server
  must check the token on every request that returns or changes private data.
${
  project.otherSignIn.length > 0
    ? `- This project already uses ${project.otherSignIn.map((name) => `\`${name}\``).join(", ")}. Ask the person whether
  SentinelAuth replaces it, and what happens to the existing users, before you
  change anything.
`
    : ""
}
## Already done

- The package \`@sentinelauth/${project.kind === "plain" ? "sdk" : "react"}\` was installed.
${project.kind === "next" || (project.kind === "react" && project.vite) ? "- The settings are in `.env.local`. The app's host needs the same ones.\n" : ""}- The key works from ${project.origin}.
${outcome.added.map((path) => `- Added \`${path}\`.\n`).join("")}
## To do

${numbered.join("\n")}
## If something doesn't work

| What you see | What to do |
| --- | --- |
| "This app doesn't allow sign-ins from …" | The person adds that exact address under Settings → Allowed origins in the dashboard. |
| "This publishable key doesn't work" | Copy it again from API keys in the dashboard. |
| "Couldn't reach the sign-in server" | No connection, or a Content-Security-Policy blocks it (see above). |
| The server says the token is invalid | Send the token from \`getToken()\` as \`Authorization: Bearer …\`, and compare \`SENTINEL_JWKS_URL\` with the values below. |

## Values

- API address: \`${app.api}\`
- Publishable key: \`${app.key}\`
- Token keys (JWKS URL): \`${app.jwksUrl}\`
- Dashboard: https://dashboard.sentinelauth.org
- All components and options: ${REPOSITORY}/tree/main/${project.kind === "plain" ? "sdk" : "packages/react"}#readme
`;
}

type Step = [title: string, body: string];
const block = (code: string, language = "tsx") =>
  `\`\`\`${language}\n${code.trim()}\n\`\`\``;

// ─── Next.js ─────────────────────────────────────────────────────────────────

function nextSteps(project: Project, { left }: Outcome): Step[] {
  const steps: Step[] = [];
  if (!project.hasProvider) {
    steps.push([
      "Put the provider around the app",
      `${
        project.layout
          ? `The added pages work already: \`${providerLayout(project).path}\` puts the
provider around them. The rest of the app needs it too, to know who is signed in.
In \`${project.layout}\`, wrap what is inside \`<body>\`, and delete
\`${providerLayout(project).path}\`, so there is only one
provider. The root layout can stay a server component.`
          : "Wrap every page in the provider: in the App Router, in each layout that has a\n`<body>`; in the Pages Router, in `pages/_app`."
      }

${block(providerCode("process.env.NEXT_PUBLIC_SENTINEL_API_URL!", "process.env.NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY!"))}

(\`!\` is TypeScript; leave it out in JavaScript.) \`appearance\` takes the
project's colours and fonts, for example
\`appearance={{ variables: { primaryColor: "#0f766e", borderRadius: "10px" } }}\`.`,
    ]);
  }
  if (left.length > 0) {
    steps.push([
      "Place the pages that had no free place",
      `Add what each file does to the project's own page, or give it another
address and change the links and redirects to it.
${left.map(({ path, code, reason }) => `\n**\`${path}\`**: ${reason}.\n\n${block(code)}\n`).join("")}`,
    ]);
  }
  steps.push(
    [
      "Protect the pages that need sign-in",
      `Ask the person which ones. \`RequireAuth\` sends everyone else to the sign-in
page; in a layout it covers all pages below it.

${block(source("app/dashboard/layout.tsx"))}

Signed-in users land on \`/dashboard\` after signing in. If this project has a
better place, change it in the login page.`,
    ],
    [
      "Check the token in the backend",
      `${
        project.staticExport
          ? "This site is built as plain files, so the check belongs in the API that it calls. In Node:"
          : `Every API route that returns or changes private data needs this check. Move
it into one function and use it in all of them. Server components and server
actions don't get the token by themselves: load private data through an API route.`
      }

${block(source("app/api/me/route.ts"), "ts")}

In the browser, send the token with each request:

${block(TOKEN_IN_REACT)}

Keep this project's own data about a user under \`payload.sub\`, the user's id.
Never take a user's id from the request itself.`,
    ]
  );
  return steps;
}

const TOKEN_IN_REACT = `const { getToken } = useAuth();
const res = await fetch("/api/…", {
  headers: { Authorization: \`Bearer \${await getToken()}\` },
});`;

const providerCode = (api: string, key: string) => `
import { SentinelAuthProvider } from "@sentinelauth/react";

<SentinelAuthProvider apiUrl={${api}} publishableKey={${key}}>
  {children}
</SentinelAuthProvider>`;

// ─── React without Next.js ───────────────────────────────────────────────────

function reactSteps(project: Project, app: App): Step[] {
  const provider = project.vite
    ? providerCode(
        "import.meta.env.VITE_SENTINEL_API_URL",
        "import.meta.env.VITE_SENTINEL_PUBLISHABLE_KEY"
      )
    : providerCode(JSON.stringify(app.api), JSON.stringify(app.key));
  const pages = PAGES.filter((path) => !path.startsWith("app/api/")).map(
    (path) => {
      const { code } = fitted(path, project);
      return `\n**${path.replace(/^app|\/page\.tsx$/g, "").replace("/layout.tsx", " (around every page below it)")}**\n\n${block(code)}\n`;
    }
  );
  return [
    ["Put the provider around the app", block(provider)],
    [
      "Add the pages",
      `These are written for Next.js. Keep the SentinelAuth components as they are, and
use this project's own router for \`Link\`, \`useRouter\` and the addresses. Leave
out \`"use client"\`.
${pages.join("")}`,
    ],
    [
      "Protect the pages that need sign-in",
      "Ask the person which ones, and put them inside `RequireAuth`, as in the `/dashboard` layout above. Without Next.js, use its `onUnauthenticated` or `redirectTo` option to go to the sign-in page.",
    ],
    [
      "Check the token in the backend",
      `${backend(app)}

In the browser, send the token with each request:

${block(TOKEN_IN_REACT)}`,
    ],
  ];
}

// ─── Without React ───────────────────────────────────────────────────────────

function plainSteps(app: App): Step[] {
  const pages = Object.entries(PLAIN_FILES).map(
    ([path, code]) =>
      `\n**\`${path}\`**\n\n${block(
        code
          .replace(/apiUrl: "[^"]*"/, `apiUrl: "${app.api}"`)
          .replace("pk_your_key", app.key),
        path.endsWith(".js") ? "js" : "html"
      )}\n`
  );
  return [
    [
      "Add the pages",
      `The components are Web Components, so they work in Vue, Svelte, Angular and plain
HTML pages alike. Fit these into this project's own pages and router. They need a
bundler and run only in the browser, not while a page is rendered on the server.
${pages.join("")}`,
    ],
    [
      "Protect the pages that need sign-in",
      "Ask the person which ones. Wait for `auth.ready`, then send people to the sign-in page if `auth.isAuthenticated()` is false, as `account.html` does (`RequireAuth` is only in the React package).",
    ],
    [
      "Check the token in the backend",
      `${backend(app)}

In the browser, send \`await auth.getValidAccessToken()\` with each request, as
\`Authorization: Bearer …\`.`,
    ],
  ];
}

const backend = (
  app: App
) => `Every request that returns or changes private data needs this check on the server.
Any JWT library can do it: algorithm RS256, issuer \`sentinelauth\`, and the keys from
\`${app.jwksUrl}\`.
In Node, with \`npm install jose\` and that address as \`SENTINEL_JWKS_URL\`:

${block(source("app/api/me/route.ts"), "ts")}

Keep this project's own data about a user under \`payload.sub\`, the user's id.
Never take a user's id from the request itself.`;

// ─── For every project ───────────────────────────────────────────────────────

const lastSteps = (project: Project): Step[] => [
  [
    "Link to it",
    "Add links to the sign-up and sign-in pages where visitors look for them, and a sign-out button for signed-in users.",
  ],
  [
    "Allow the API in the Content-Security-Policy, if there is one",
    "Look for `Content-Security-Policy` in the project. If it is there, add the API address to `connect-src`, and `https://challenges.cloudflare.com` to `script-src` and `frame-src` for the bot check on sign-ups.",
  ],
  [
    "Try it",
    `- Run the project's type check, tests and build.
- Start it on ${project.origin}. Signed out, a protected page must lead to the
  sign-in page, and a protected API route must answer 401.
- The person creates an account with a real email address (a code is sent to it)
  and signs in. Don't make up addresses: the emails are really sent.`,
  ],
  [
    "Tell the person what is left for them",
    "- Before going live: add the app's public address (`https://…`) under Settings →\n  Allowed origins in the dashboard, and add the settings at the app's host.\n- Which files you changed, and anything you weren't sure about.",
  ],
];
