/** The quickstart's Next.js files, for a new project and for one that exists. */
import { NEXT_FILES } from "../../../dashboard/lib/quickstart-files";
import type { Project } from "./project";

export const NEXT_VERSION = "^16.5.3";
export const REACT_VERSION = "^19.2.8";
export const JOSE_VERSION = "^6.0.0";

type Path = keyof typeof NEXT_FILES;
export const source = (path: Path) => NEXT_FILES[path].trimStart();

/** The pages, without the settings and the root layout every project has. */
export const PAGES = (Object.keys(NEXT_FILES) as Path[]).filter(
  (path) => path !== ".env.local" && path !== "app/layout.tsx"
);

/** The address a file answers: `app/login/page.tsx` is `/login`. */
export const routeOf = (path: string) =>
  path.replace(/^app/, "").replace(/\/\w+\.\w+$/, "");

/**
 * The added pages get a folder of their own with the provider around them, so
 * that they work, and the project builds, before anyone edits its own layout.
 * Next.js leaves a name in brackets out of the address.
 */
const GROUP = "(sentinelauth)";

/** Where a page goes in this project, and its code in the right language. */
export function fitted(path: Path, project: Project, grouped = true) {
  const api = path.startsWith("app/api/");
  const folder = `${project.appDir ?? "app"}${grouped && project.layout && !api ? `/${GROUP}` : ""}`;
  return inLanguage(
    path.replace(/^app/, () => folder),
    source(path),
    project
  );
}

export function providerLayout(project: Project) {
  return inLanguage(
    `${project.appDir}/${GROUP}/layout.tsx`,
    `import { SentinelAuthProvider } from "@sentinelauth/react";

/**
 * Gives the sign-in pages in this folder what they need. To know who is signed
 * in on your other pages too, move the provider to your root layout and delete
 * this file.
 */
export default function SentinelAuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <SentinelAuthProvider
      apiUrl={process.env.NEXT_PUBLIC_SENTINEL_API_URL!}
      publishableKey={process.env.NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY!}
    >
      {children}
    </SentinelAuthProvider>
  );
}
`,
    project
  );
}

function inLanguage(path: string, code: string, { typescript }: Project) {
  if (typescript) return { path, code };
  return {
    path: path.replace(/\.tsx$/, ".jsx").replace(/\.ts$/, ".js"),
    code: withoutTypes(code),
  };
}

/** Enough for the files above; the tests parse every result as JavaScript. */
export function withoutTypes(code: string): string {
  return code
    .replace(/: \{ children: React\.ReactNode \}/g, "")
    .replace(/\((\w+): Request\)/g, "($1)")
    .replace(/useState<[^>]+>/g, "useState")
    .replace(/(process\.env\.\w+)!/g, "$1");
}

/** A whole project around the quickstart's files. */
export function newProject(name: string, sdkVersion: string) {
  const files: Record<string, string> = {
    "package.json": `${JSON.stringify(
      {
        name,
        version: "0.1.0",
        private: true,
        scripts: { dev: "next dev", build: "next build", start: "next start" },
        dependencies: {
          "@sentinelauth/react": `^${sdkVersion}`,
          jose: JOSE_VERSION,
          next: NEXT_VERSION,
          react: REACT_VERSION,
          "react-dom": REACT_VERSION,
        },
        devDependencies: {
          "@types/node": "^22",
          "@types/react": "^19",
          "@types/react-dom": "^19",
          typescript: "^5",
        },
      },
      null,
      2
    )}\n`,
    "tsconfig.json": `${JSON.stringify(
      {
        compilerOptions: {
          target: "ES2017",
          lib: ["dom", "dom.iterable", "esnext"],
          allowJs: true,
          skipLibCheck: true,
          strict: true,
          noEmit: true,
          esModuleInterop: true,
          module: "esnext",
          moduleResolution: "bundler",
          resolveJsonModule: true,
          isolatedModules: true,
          jsx: "react-jsx",
          incremental: true,
          plugins: [{ name: "next" }],
          paths: { "@/*": ["./*"] },
        },
        include: [
          "next-env.d.ts",
          "**/*.ts",
          "**/*.tsx",
          ".next/types/**/*.ts",
          ".next/dev/types/**/*.ts",
        ],
        exclude: ["node_modules"],
      },
      null,
      2
    )}\n`,
    ".gitignore": `node_modules
.next
out
.env*.local
next-env.d.ts
*.tsbuildinfo
.DS_Store
`,
    "app/layout.tsx": `import type { Metadata } from "next";
${source("app/layout.tsx").replace(
  "\n\nexport",
  `
import "./globals.css";

export const metadata: Metadata = { title: ${JSON.stringify(name)} };

export`
)}`,
    "app/page.tsx": HOME_PAGE,
    "app/globals.css": STYLES,
  };
  for (const path of PAGES) files[path] = source(path);
  return files;
}

const HOME_PAGE = `"use client";
import { SignedIn, SignedOut } from "@sentinelauth/react";
import Link from "next/link";

export default function Home() {
  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Welcome</h1>
      <SignedOut>
        <p>
          <Link href="/signup">Create an account</Link> or{" "}
          <Link href="/login">sign in</Link>.
        </p>
      </SignedOut>
      <SignedIn>
        <p>
          You&apos;re signed in. Go to your{" "}
          <Link href="/dashboard">dashboard</Link>.
        </p>
      </SignedIn>
    </main>
  );
}
`;

const STYLES = `* {
  box-sizing: border-box;
}

body {
  margin: 0;
  padding: 0 1rem;
  background: #fafafa;
  color: #18181b;
  font-family: system-ui, sans-serif;
  line-height: 1.5;
}

h1 {
  font-size: 1.5rem;
}

a {
  color: #0f766e;
}

button {
  padding: 0.5rem 1rem;
  border: 1px solid #d4d4d8;
  border-radius: 6px;
  background: #fff;
  font: inherit;
  cursor: pointer;
}
`;
