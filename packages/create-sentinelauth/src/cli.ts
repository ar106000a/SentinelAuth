import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { API_URL } from "../../../dashboard/lib/quickstart-files";
import react from "../../react/package.json";
import { checkKey } from "./connect";
import { writeGuide } from "./guide";
import {
  JOSE_VERSION,
  PAGES,
  fitted,
  newProject,
  providerLayout,
  routeOf,
  source,
} from "./next-files";
import { Stop, packageManager, readProject, type Project } from "./project";

/** Everything outside this program that it touches, except the project's files. */
export interface Io {
  cwd: string;
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  print: (line?: string) => void;
  /** null when nobody is at a terminal, such as when an AI assistant runs it. */
  ask: ((question: string) => Promise<string>) | null;
  /** Runs a program where the person can see it, and returns its exit code. */
  run: (command: string, args: string[], cwd: string) => number;
  /** Whether a program is installed. */
  has: (command: string) => boolean;
}

const COMMAND = "npm create sentinelauth@latest";
const DASHBOARD = "https://dashboard.sentinelauth.org";
const GUIDE = "SENTINELAUTH.md";
const PROMPT = `Read ${GUIDE} and finish the setup.`;

const HELP = `Add SentinelAuth sign-in to your app.

  ${COMMAND} pk_your_key            in your project, or in an empty folder
  ${COMMAND} pk_your_key my-app     a new Next.js project in my-app

Your publishable key (pk_…) is in the dashboard, under API keys:
${DASHBOARD}/app/api-keys

  --api <address>   your own SentinelAuth server
  --yes             don't ask before adding files to an existing project
  --help            show this

npm needs a -- before these: ${COMMAND} pk_your_key -- --yes

It only adds files. It never changes or replaces your code; it installs the
package and adds missing lines to .env.local.`;

/** Returns the exit code. */
export async function main(argv: string[], io: Io): Promise<number> {
  try {
    return await setUp(argv, io);
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    io.print(error.message);
    return 1;
  }
}

async function setUp(argv: string[], io: Io): Promise<number> {
  const options = readArguments(argv);
  if (options.help) {
    io.print(HELP);
    return 0;
  }
  const key = options.key ?? (await askForKey(io));
  const { root, isNew } = await chooseFolder(options.folder, io);
  const app = { api: options.api, key, sdkVersion: react.version };

  if (isNew) {
    const jwksUrl = await checkKey(app, "http://localhost:3000", io);
    return createProject(root, { ...app, jwksUrl }, io);
  }
  const project = readProject(root);
  const jwksUrl = await checkKey(app, project.origin, io);
  return addToProject(project, { ...app, jwksUrl }, options.yes, io);
}

function readArguments(argv: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        api: { type: "string", default: API_URL },
        yes: { type: "boolean", short: "y", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new Stop(`${(error as Error).message}\n\n${HELP}`);
  }
  const { values, positionals } = parsed;
  const key = positionals.find((word) => /^[ps]k_/.test(word));
  const [folder, ...more] = positionals.filter((word) => word !== key);
  if (more.length > 0) {
    throw new Stop(`Name one folder, not ${more.length + 1}.\n\n${HELP}`);
  }
  let api: URL;
  try {
    api = new URL(values.api);
    if (!/^https?:$/.test(api.protocol)) throw new Error();
  } catch {
    throw new Stop(
      "--api needs a web address, such as https://auth.example.com"
    );
  }
  return {
    ...values,
    api: api.href.replace(/\/+$/, ""),
    folder,
    key: key === undefined ? undefined : checkedKey(key),
  };
}

function checkedKey(key: string): string {
  if (key.startsWith("sk_")) {
    throw new Stop(
      "That's your secret key. It must never be in an app that runs in the browser, and this command doesn't need it. It wasn't sent anywhere, but it may be in your terminal's history now.\nUse the publishable key (pk_…) from API keys in the dashboard instead."
    );
  }
  if (!/^pk_[\w-]+$/.test(key)) {
    throw new Stop("That isn't a publishable key. It starts with pk_.");
  }
  return key;
}

async function askForKey(io: Io): Promise<string> {
  const where = `${DASHBOARD}/app/api-keys`;
  if (!io.ask) {
    throw new Stop(
      `Add your publishable key: ${COMMAND} pk_your_key\nIt's in the dashboard, under API keys: ${where}`
    );
  }
  io.print(
    `Your publishable key is in the dashboard, under API keys:\n${where}`
  );
  return checkedKey((await io.ask("Publishable key (pk_…): ")).trim());
}

/** What a folder can hold and still count as empty. */
const ALMOST_NOTHING =
  /^(\.git|\.gitignore|\.gitattributes|\.DS_Store|\.idea|\.vscode|README\.md|LICENSE)$/;

async function chooseFolder(folder: string | undefined, io: Io) {
  const look = (path: string) => {
    const root = resolve(io.cwd, path);
    if (!existsSync(root)) return { root, isNew: true };
    if (existsSync(join(root, "package.json"))) return { root, isNew: false };
    return readdirSync(root).every((name) => ALMOST_NOTHING.test(name))
      ? { root, isNew: true }
      : null;
  };

  const found = look(folder ?? ".");
  if (found) return found;
  if (folder === undefined) {
    io.print("There is no package.json here, so this isn't a web project yet.");
    const name = (
      await io.ask?.("Name of the folder for a new Next.js project: ")
    )?.trim();
    const chosen = name ? look(name) : null;
    if (chosen) return chosen;
    if (!name) {
      throw new Stop(
        `Run this in your project's folder, or name a folder for a new one: ${COMMAND} pk_your_key my-app\nNo JavaScript project? See https://sentinelauth.org/quickstart#without-react`
      );
    }
  }
  throw new Stop(
    "That folder already has files in it, but no package.json. Choose another name."
  );
}

export interface App {
  api: string;
  key: string;
  jwksUrl: string;
  sdkVersion: string;
}

const nextSettings = (app: App) => ({
  NEXT_PUBLIC_SENTINEL_API_URL: app.api,
  NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY: app.key,
  SENTINEL_JWKS_URL: app.jwksUrl,
});

/** Writes a file that isn't there yet; false if it is. */
function addFile(root: string, path: string, content: string): boolean {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  try {
    writeFileSync(file, content, { flag: "wx" });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

// ─── A new project ───────────────────────────────────────────────────────────

function createProject(root: string, app: App, io: Io): number {
  const name =
    basename(root)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "my-app";
  for (const [path, content] of Object.entries(
    newProject(name, app.sdkVersion)
  )) {
    addFile(root, path, content);
  }
  addSettings(root, nextSettings(app));
  io.print(`Created a Next.js project in ${root}\n`);

  const manager = packageManager(root, io.env.npm_config_user_agent);
  const enter = root === resolve(io.cwd) ? [] : [`cd ${quoted(root, io.cwd)}`];
  const installed = io.run(manager, ["install"], root) === 0;
  io.print(
    [
      "",
      installed
        ? "Ready. Start it:"
        : "The files are there, but the packages couldn't be installed. Try again:",
      "",
      ...[
        ...enter,
        ...(installed ? [] : [`${manager} install`]),
        `${manager} run dev`,
      ].map((line) => `  ${line}`),
      "",
      "Then open http://localhost:3000 and create an account. You'll see the sign-in,\nwith its risk score, under Audit logs in the dashboard.",
    ].join("\n")
  );
  return installed ? 0 : 1;
}

function quoted(root: string, cwd: string): string {
  const path = dirname(root) === resolve(cwd) ? basename(root) : root;
  return /[^\w./\\:-]/.test(path) ? `"${path}"` : path;
}

// ─── A project that exists ───────────────────────────────────────────────────

/** What is done and what is left, for the person and for the guide. */
export interface Outcome {
  added: string[];
  /** Pages this command couldn't place, with their code. */
  left: { path: string; code: string; reason: string }[];
}

async function addToProject(
  project: Project,
  app: App,
  yes: boolean,
  io: Io
): Promise<number> {
  const { files, left } =
    project.kind === "next" ? planPages(project) : { files: {}, left: [] };
  const settings =
    project.kind === "next"
      ? nextSettings(app)
      : project.kind === "react" && project.vite
        ? {
            VITE_SENTINEL_API_URL: app.api,
            VITE_SENTINEL_PUBLISHABLE_KEY: app.key,
          }
        : null;
  const packages = [
    `@sentinelauth/${project.kind === "plain" ? "sdk" : "react"}@^${app.sdkVersion}`,
    ...(project.kind === "next" && !project.staticExport
      ? [`jose@${JOSE_VERSION}`]
      : []),
  ];
  const manager = packageManager(project.root, io.env.npm_config_user_agent);
  const install = [manager === "npm" ? "install" : "add", ...packages];

  io.print("This will:");
  io.print(`  install ${packages.join(" and ")}`);
  if (settings && readSettings(project.root, settings).missing.length > 0) {
    io.print("  add your key to .env.local");
  }
  for (const path of [...Object.keys(files), GUIDE]) {
    if (!existsSync(join(project.root, path))) io.print(`  add ${path}`);
  }
  io.print("None of your own code is changed.\n");
  if (io.ask && !yes) {
    const answer = (await io.ask("Go on? (Y/n) ")).trim();
    if (!/^(y|yes)?$/i.test(answer)) {
      io.print("Nothing was changed.");
      return 1;
    }
  }

  const added = Object.entries(files)
    .filter(([path, code]) => addFile(project.root, path, code))
    .map(([path]) => path);
  if (settings) {
    for (const name of addSettings(project.root, settings)) {
      io.print(
        `.env.local already has another value for ${name}. I left it; the one for this key is ${settings[name as keyof typeof settings]}`
      );
    }
  }
  if (
    !addFile(project.root, GUIDE, writeGuide(project, app, { added, left }))
  ) {
    io.print(`${GUIDE} was already there, so I left it as it is.`);
  }

  if (io.run(manager, install, project.root) !== 0) {
    io.print(
      `\nThe files are there, but the packages couldn't be installed. Run this again:\n\n  ${manager} ${install.join(" ")}`
    );
    return 1;
  }
  io.print(
    `\nDone.${project.layout ? ` Start your app and open ${project.origin}/signup to try it.` : ""}\nWhat's left depends on your project, such as which pages need sign-in.\n${GUIDE} explains it. Give this to your AI assistant (Claude Code, Cursor and so on),\nor follow it yourself:\n\n  ${PROMPT}\n`
  );
  await offerAssistant(project.root, yes, io);
  return 0;
}

/** The quickstart's pages that have a free place in this project. */
function planPages(project: Project) {
  const files: Record<string, string> = {};
  const left: Outcome["left"] = [];

  for (const page of PAGES) {
    const { path, code } = fitted(page, project);
    // A layout has no address of its own.
    const route = page.endsWith("/layout.tsx") ? null : routeOf(page);
    const existing = sameFile(project.root, path);

    if (route === "/api/me" && project.staticExport) continue;
    if (!project.layout) {
      const reason = "there is no `app/layout` file that covers every page";
      left.push({ path, code, reason });
    } else if (existing !== null) {
      continue; // from an earlier run, maybe changed since
    } else if (route && project.routes.has(route)) {
      const reason = `the project already has \`${route}\``;
      left.push({ path: fitted(page, project, false).path, code, reason });
    } else files[path] = code;
  }

  if (project.layout && !project.hasProvider) {
    const { path, code } = providerLayout(project);
    if (sameFile(project.root, path) === null) files[path] = code;
  }
  return { files, left };
}

/** A file at this path, whichever language it is in; null if there is none. */
function sameFile(root: string, path: string): string | null {
  const base = path.replace(/\.\w+$/, "");
  const found = ["tsx", "ts", "jsx", "js"].find((ext) =>
    existsSync(join(root, `${base}.${ext}`))
  );
  return found ? readFileSync(join(root, `${base}.${found}`), "utf8") : null;
}

/** Which of these lines .env.local doesn't have, or has with another value. */
function readSettings(root: string, settings: Record<string, string>) {
  const file = join(root, ".env.local");
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const has = new Map(
    [...text.matchAll(/^\s*(?:export\s+)?(\w+)\s*=[ \t]*(.*)$/gm)].map(
      ([, name, value]) => [name, value.trim().replace(/^(["'])(.*)\1$/, "$2")]
    )
  );
  const names = Object.keys(settings);
  return {
    file,
    text,
    missing: names.filter((name) => !has.has(name)),
    different: names.filter(
      (name) => has.has(name) && has.get(name) !== settings[name]
    ),
  };
}

/** Adds the missing lines. Returns the names it has with another value. */
function addSettings(root: string, settings: Record<string, string>) {
  const { file, text, missing, different } = readSettings(root, settings);
  if (missing.length > 0) {
    const gap = text === "" || text.endsWith("\n") ? "" : "\n";
    const lines = missing.map((name) => `${name}=${settings[name]}\n`);
    appendFileSync(file, gap + lines.join(""));
  }
  return different;
}

const ASSISTANTS = { claude: "Claude Code", codex: "Codex" };

async function offerAssistant(root: string, yes: boolean, io: Io) {
  const command = Object.keys(ASSISTANTS).find(io.has);
  if (!command || !io.ask || yes) return;
  const name = ASSISTANTS[command as keyof typeof ASSISTANTS];
  const answer = await io.ask(`Start ${name} with this now? (y/N) `);
  if (/^y(es)?$/i.test(answer.trim())) io.run(command, [PROMPT], root);
}
