/** What is in the folder the command runs in. Only reads. */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  packageManager?: string;
  workspaces?: unknown;
}

export interface Project {
  root: string;
  kind: "next" | "react" | "plain";
  /** Next.js: the layout that covers every page in the App Router, if any. */
  layout: string | null;
  /** That layout already has SentinelAuth's provider. */
  hasProvider: boolean;
  /** Next.js: the App Router folder, if it has such a layout. */
  appDir: string | null;
  typescript: boolean;
  vite: boolean;
  /** Next.js builds plain files, so there is no server for an API route. */
  staticExport: boolean;
  /** The address of the development server. */
  origin: string;
  /** Paths that pages and API routes already answer, such as `/login`. */
  routes: Set<string>;
  /** Other sign-in packages. */
  otherSignIn: string[];
}

/** A reason to stop, in words for the person who ran the command. */
export class Stop extends Error {}

const CODE = /\.(tsx|ts|jsx|js)$/;
const OTHER_SIGN_IN =
  /^(next-auth|@auth\/|@clerk\/|better-auth$|@auth0\/|@supabase\/(ssr|auth)|@workos-inc\/|@kinde-oss\/|firebase$|passport$|lucia$)/;

export function readProject(root: string): Project {
  const pkg = readPackage(root);
  const deps = { ...pkg.devDependencies, ...pkg.dependencies };
  const inRoot = (path: string) => existsSync(join(root, path));

  if (deps.expo || deps["react-native"]) {
    throw new Stop(
      "This is a React Native app. SentinelAuth's sign-in runs in a browser and doesn't support mobile apps yet."
    );
  }
  const kind = deps.next ? "next" : deps.react ? "react" : "plain";
  if (kind === "plain" && (pkg.workspaces || inRoot("pnpm-workspace.yaml"))) {
    throw new Stop(
      "This folder holds several projects. Run the command again in the folder of the app that needs sign-in."
    );
  }
  const react = /\d+/.exec(deps.react ?? "")?.[0];
  if (react && Number(react) < 18) {
    throw new Stop(
      `This project uses React ${react}. SentinelAuth needs React 18 or later.`
    );
  }

  const layouts = ["app", "src/app"].flatMap((dir) =>
    ["tsx", "jsx", "js", "ts"].map((ext) => `${dir}/layout.${ext}`)
  );
  const layout = (kind === "next" && layouts.find(inRoot)) || null;
  const config = readdirSync(root).find((name) =>
    /^next\.config\.\w+$/.test(name)
  );
  const vite = Boolean(deps.vite);
  const port =
    /(?:^|\s)(?:-p|--port)[ =](\d+)/.exec(pkg.scripts?.dev ?? "")?.[1] ??
    (vite && kind !== "next" ? "5173" : "3000");

  return {
    root,
    kind,
    layout,
    hasProvider:
      layout !== null &&
      readFileSync(join(root, layout), "utf8").includes("SentinelAuthProvider"),
    appDir: layout && dirname(layout),
    typescript: inRoot("tsconfig.json"),
    vite,
    staticExport:
      kind === "next" &&
      config !== undefined &&
      /output\s*:\s*["'`]export/.test(readFileSync(join(root, config), "utf8")),
    origin: `http://localhost:${port}`,
    routes: kind === "next" ? readRoutes(root) : new Set(),
    otherSignIn: Object.keys(deps).filter((name) => OTHER_SIGN_IN.test(name)),
  };
}

function readPackage(root: string): PackageJson {
  try {
    // Some editors on Windows put a byte order mark first.
    const text = readFileSync(join(root, "package.json"), "utf8");
    return JSON.parse(text.replace(/^\uFEFF/, "")) as PackageJson;
  } catch {
    throw new Stop("Couldn't read package.json in this folder.");
  }
}

function readRoutes(root: string): Set<string> {
  const routes = new Set<string>();
  const add = (segments: string[]) =>
    // (groups) and @slots are folders that aren't part of the address.
    routes.add(
      `/${segments.filter((s) => !/^(\(.*\)|@.*)$/.test(s)).join("/")}`
    );

  for (const base of ["", "src/"]) {
    for (const file of filesIn(join(root, `${base}app`))) {
      const name = file.pop()!;
      if (/^(page|route)\.(tsx|ts|jsx|js|mdx?)$/.test(name)) add(file);
    }
    for (const file of filesIn(join(root, `${base}pages`))) {
      const name = file.pop()!;
      if (!CODE.test(name)) continue;
      const page = name.replace(CODE, "");
      add(page === "index" ? file : [...file, page]);
    }
  }
  return routes;
}

/** Every file below a folder, as its path in parts. */
function filesIn(folder: string): string[][] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(folder, join(entry.parentPath ?? entry.path, entry.name)).split(
        sep
      )
    );
}

const LOCK_FILES = {
  "pnpm-lock.yaml": "pnpm",
  "yarn.lock": "yarn",
  "bun.lock": "bun",
  "bun.lockb": "bun",
  "package-lock.json": "npm",
};
export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

/**
 * The project's own package manager: by its lock file (in a monorepo, further
 * up in the same repository), its package.json, or else the one running us.
 */
export function packageManager(root: string, userAgent = ""): PackageManager {
  const byName = (text: string) =>
    /^(npm|pnpm|yarn|bun)\b/.exec(text)?.[1] as PackageManager | undefined;

  for (const folder of upToRepository(root)) {
    for (const [file, name] of Object.entries(LOCK_FILES)) {
      if (existsSync(join(folder, file))) return name as PackageManager;
    }
    if (existsSync(join(folder, "package.json"))) {
      const named = byName(readPackage(folder).packageManager ?? "");
      if (named) return named;
    }
  }
  return byName(userAgent) ?? "npm";
}

/** The folder and its parents up to the repository; without one, just it. */
function upToRepository(root: string): string[] {
  const folders = [root];
  while (!existsSync(join(folders.at(-1)!, ".git"))) {
    const parent = dirname(folders.at(-1)!);
    if (parent === folders.at(-1)) return [root];
    folders.push(parent);
  }
  return folders;
}
