import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { transformSync } from "esbuild";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NEXT_FILES } from "../../../dashboard/lib/quickstart-files";
import { main, type Io } from "./cli";

const KEY = "pk_test_1234567890";
const JWKS = "https://api.sentinelauth.org/tenants/t-1/.well-known/jwks.json";

let root: string;
let output: string[];
let requests: { url: string; headers: Record<string, string> }[];
let commands: string[];
let answers: string[];
let reply: () => { status: number; body: unknown };

const ok = () => ({
  status: 200,
  body: { success: true, data: { google: false, jwksUrl: JWKS } },
});
const refusal = (code: string, status: number) => () => ({
  status,
  body: { success: false, error: { code, message: "The API's reason." } },
});

function io(over: Partial<Io> = {}): Io {
  return {
    cwd: root,
    env: {},
    fetch: (async (url: string, init: RequestInit) => {
      requests.push({
        url: String(url),
        headers: init.headers as Record<string, string>,
      });
      const { status, body } = reply();
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch,
    print: (line = "") => void output.push(line),
    ask: null,
    run: (command, args) => {
      commands.push([command, ...args].join(" "));
      return 0;
    },
    has: () => false,
    ...over,
  };
}
/** Someone at a terminal who gives these answers. */
const asked: string[] = [];
const person = (...given: string[]): Partial<Io> => {
  answers = given;
  return {
    ask: async (question) => {
      asked.push(question);
      if (answers.length === 0) throw new Error(`Not expected: ${question}`);
      return answers.shift()!;
    },
  };
};

function project(files: Record<string, string | object>) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(
      join(root, path),
      typeof content === "string" ? content : JSON.stringify(content)
    );
  }
}
const nextApp = {
  "package.json": { dependencies: { next: "15.0.0", react: "19.0.0" } },
  "tsconfig.json": "{}",
  "app/layout.tsx": "export default function L() {}",
  "app/page.tsx": "export default function P() {}",
};
const read = (path: string) => readFileSync(join(root, path), "utf8");
const has = (path: string) => existsSync(join(root, path));
const said = () => output.join("\n");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "create-sentinelauth-"));
  output = [];
  requests = [];
  commands = [];
  answers = [];
  asked.length = 0;
  reply = ok;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("before anything is written", () => {
  const nothingWritten = () => expect(readdirSync(root)).toEqual([]);

  it("checks the key and the app's address with the API", async () => {
    expect(await main([KEY, "shop"], io())).toBe(0);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toMatch(
      /^https:\/\/api\.sentinelauth\.org\/api\/auth\/providers\?sdk=\d/
    );
    expect(requests[0].headers).toMatchObject({
      Authorization: `Bearer ${KEY}`,
      Origin: "http://localhost:3000",
    });
  });

  it("refuses the secret key and doesn't send it", async () => {
    expect(await main(["sk_live_abc", "shop"], io())).toBe(1);
    expect(said()).toContain("secret key");
    expect(said()).not.toContain("sk_live_abc");
    expect(requests).toEqual([]);
    nothingWritten();
  });

  it("stops at a key that doesn't work", async () => {
    reply = refusal("AUTHENTICATION_ERROR", 401);
    expect(await main([KEY, "shop"], io())).toBe(1);
    expect(said()).toContain("publishable key doesn't work");
    nothingWritten();
  });

  it("stops at an address that isn't allowed, and says where to add it", async () => {
    reply = refusal("ORIGIN_NOT_ALLOWED", 403);
    expect(await main([KEY, "shop"], io())).toBe(1);
    expect(said()).toContain("http://localhost:3000");
    expect(said()).toContain("https://dashboard.sentinelauth.org/app/settings");
    nothingWritten();
  });

  it("waits for a person to allow the address, then goes on", async () => {
    reply = refusal("ORIGIN_NOT_ALLOWED", 403);
    const someone = person("");
    const ask = someone.ask!;
    someone.ask = async (question) => {
      reply = ok;
      return ask(question);
    };
    expect(await main([KEY, "shop"], io(someone))).toBe(0);
    expect(requests).toHaveLength(2);
    expect(has("shop/package.json")).toBe(true);
  });

  it("stops when the API can't be reached", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    expect(await main([KEY, "shop"], io({ fetch }))).toBe(1);
    expect(said()).toContain("Couldn't reach https://api.sentinelauth.org");
    nothingWritten();
  });

  it("asks a person for the key, and an assistant to pass it", async () => {
    expect(await main(["shop"], io())).toBe(1);
    expect(said()).toContain("npm create sentinelauth@latest pk_");
    nothingWritten();
    expect(await main(["shop"], io(person(KEY)))).toBe(0);
    expect(read("shop/.env.local")).toContain(KEY);
  });

  it("uses your own server when you name one", async () => {
    await main([KEY, "shop", "--api", "https://auth.acme.com/"], io());
    expect(requests[0].url).toMatch(/^https:\/\/auth\.acme\.com\/api\/auth/);
    expect(read("shop/.env.local")).toContain(
      "NEXT_PUBLIC_SENTINEL_API_URL=https://auth.acme.com\n"
    );
  });

  it("doesn't accept an address with a line break from the API", async () => {
    reply = () => ({
      status: 200,
      body: { data: { jwksUrl: "https://a.b/\nNODE_OPTIONS=--inspect" } },
    });
    expect(await main([KEY, "shop"], io())).toBe(1);
    nothingWritten();
  });

  it("explains itself", async () => {
    expect(await main(["--help"], io())).toBe(0);
    expect(said()).toContain("npm create sentinelauth@latest");
    expect(await main(["--nonsense"], io())).toBe(1);
  });
});

describe("a new project", () => {
  it("has the quickstart's pages, its own values and what an app needs", async () => {
    await main([KEY, "My Shop"], io());
    for (const [path, content] of Object.entries(NEXT_FILES)) {
      if (path === ".env.local" || path === "app/layout.tsx") continue;
      expect(read(`My Shop/${path}`)).toBe(content.trimStart());
    }
    expect(read("My Shop/.env.local")).toBe(
      [
        "NEXT_PUBLIC_SENTINEL_API_URL=https://api.sentinelauth.org",
        `NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY=${KEY}`,
        `SENTINEL_JWKS_URL=${JWKS}`,
        "",
      ].join("\n")
    );
    expect(read("My Shop/app/layout.tsx")).toContain("SentinelAuthProvider");
    expect(read("My Shop/app/layout.tsx")).toContain("./globals.css");
    expect(read("My Shop/.gitignore")).toContain(".env*.local");
    const pkg = JSON.parse(read("My Shop/package.json"));
    expect(pkg.name).toBe("my-shop");
    expect(Object.keys(pkg.dependencies).sort()).toEqual([
      "@sentinelauth/react",
      "jose",
      "next",
      "react",
      "react-dom",
    ]);
    for (const path of ["app/page.tsx", "app/globals.css", "tsconfig.json"]) {
      expect(has(`My Shop/${path}`)).toBe(true);
    }
  });

  it("installs the packages and says how to start", async () => {
    await main([KEY, "shop"], io());
    expect(commands).toEqual(["npm install"]);
    expect(said()).toContain("cd shop");
    expect(said()).toContain("npm run dev");
  });

  it("uses the package manager that started it", async () => {
    const env = { npm_config_user_agent: "pnpm/10.33.0 npm/? node/v22" };
    await main([KEY, "shop"], io({ env }));
    expect(commands).toEqual(["pnpm install"]);
  });

  it("can be made in the empty folder you are in", async () => {
    project({ ".git/HEAD": "ref: refs/heads/main" });
    await main([KEY], io());
    expect(has("app/login/page.tsx")).toBe(true);
    expect(said()).not.toContain("cd ");
  });

  it("asks for a name in a folder with other things in it", async () => {
    project({ "holiday.txt": "" });
    expect(await main([KEY], io())).toBe(1);
    expect(await main([KEY], io(person("shop")))).toBe(0);
    expect(has("shop/package.json")).toBe(true);
  });

  it("doesn't touch a folder that has files but no web project", async () => {
    project({ "shop/notes.txt": "mine" });
    expect(await main([KEY, "shop"], io())).toBe(1);
    expect(readdirSync(join(root, "shop"))).toEqual(["notes.txt"]);
  });

  it("keeps the files and says what to run if installing fails", async () => {
    expect(await main([KEY, "shop"], io({ run: () => 1 }))).toBe(1);
    expect(has("shop/package.json")).toBe(true);
    expect(said()).toContain("npm install");
  });
});

describe("an existing Next.js project", () => {
  it("gets the missing pages, settings, packages and instructions", async () => {
    project(nextApp);
    expect(await main([KEY], io())).toBe(0);
    for (const path of [
      "app/(sentinelauth)/layout.tsx",
      "app/(sentinelauth)/login/page.tsx",
      "app/(sentinelauth)/signup/page.tsx",
      "app/(sentinelauth)/forgot-password/page.tsx",
      "app/(sentinelauth)/dashboard/layout.tsx",
      "app/(sentinelauth)/dashboard/page.tsx",
      "app/(sentinelauth)/dashboard/security/page.tsx",
      "app/api/me/route.ts",
      "SENTINELAUTH.md",
    ]) {
      expect(has(path), path).toBe(true);
      expect(said()).toContain(path);
    }
    // Their pages work, and the project builds, before anyone edits a file.
    expect(read("app/(sentinelauth)/layout.tsx")).toContain(
      "<SentinelAuthProvider"
    );
    expect(read(".env.local")).toContain(KEY);
    expect(commands).toEqual([
      expect.stringMatching(/^npm install @sentinelauth\/react@\^\S+ jose@\^6/),
    ]);
  });

  it("never changes a file that is there", async () => {
    project({ ...nextApp, "app/login/page.tsx": "mine" });
    await main([KEY], io());
    expect(read("app/login/page.tsx")).toBe("mine");
    expect(read("app/layout.tsx")).toBe(nextApp["app/layout.tsx"]);
    expect(JSON.parse(read("package.json"))).toEqual(nextApp["package.json"]);
    expect(read("SENTINELAUTH.md")).toContain("app/layout.tsx");
  });

  it("leaves an address alone that another file already serves", async () => {
    project({
      ...nextApp,
      "app/(site)/login/page.jsx": "",
      "pages/signup/index.js": "",
      "pages/api/me.ts": "",
      "app/(app)/dashboard/page.tsx": "",
    });
    await main([KEY], io());
    const ours = (path: string) => has(`app/(sentinelauth)/${path}`);
    expect(ours("login/page.tsx")).toBe(false);
    expect(ours("signup/page.tsx")).toBe(false);
    expect(has("app/api/me/route.ts")).toBe(false);
    expect(ours("dashboard/page.tsx")).toBe(false);
    expect(ours("dashboard/security/page.tsx")).toBe(true);
    expect(ours("dashboard/layout.tsx")).toBe(true);
    expect(ours("forgot-password/page.tsx")).toBe(true);
    expect(read("SENTINELAUTH.md")).toContain("/login");
  });

  it("follows a src folder", async () => {
    project({
      "package.json": nextApp["package.json"],
      "tsconfig.json": "{}",
      "src/app/layout.tsx": "",
    });
    await main([KEY], io());
    expect(has("src/app/(sentinelauth)/login/page.tsx")).toBe(true);
    expect(has("app")).toBe(false);
  });

  it("writes plain JavaScript in a JavaScript project", async () => {
    project({
      "package.json": nextApp["package.json"],
      "app/layout.js": "",
    });
    await main([KEY], io());
    const js = [
      "app/(sentinelauth)/layout.jsx",
      "app/(sentinelauth)/login/page.jsx",
      "app/(sentinelauth)/signup/page.jsx",
      "app/(sentinelauth)/forgot-password/page.jsx",
      "app/(sentinelauth)/dashboard/layout.jsx",
      "app/(sentinelauth)/dashboard/page.jsx",
      "app/(sentinelauth)/dashboard/security/page.jsx",
      "app/api/me/route.js",
    ];
    for (const path of js) {
      expect(() =>
        transformSync(read(path), { loader: "jsx", jsx: "automatic" })
      ).not.toThrow();
    }
  });

  it("leaves pages to the assistant without one layout for all", async () => {
    project({
      "package.json": nextApp["package.json"],
      "tsconfig.json": "{}",
      "app/[locale]/layout.tsx": "",
      "app/[locale]/page.tsx": "",
    });
    await main([KEY], io());
    expect(readdirSync(join(root, "app"))).toEqual(["[locale]"]);
    expect(read("SENTINELAUTH.md")).toContain("app/login/page.tsx");
  });

  it("makes no API route in a site that is exported as plain files", async () => {
    project({
      ...nextApp,
      "next.config.mjs": `export default {output:'export'}`,
    });
    await main([KEY], io());
    expect(has("app/api")).toBe(false);
    expect(has("app/(sentinelauth)/login/page.tsx")).toBe(true);
  });

  it("adds only what is missing to .env.local", async () => {
    project({
      ...nextApp,
      ".env.local": "DB=1\nNEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY=pk_other",
    });
    await main([KEY], io());
    expect(read(".env.local")).toBe(
      [
        "DB=1",
        "NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY=pk_other",
        "NEXT_PUBLIC_SENTINEL_API_URL=https://api.sentinelauth.org",
        `SENTINEL_JWKS_URL=${JWKS}`,
        "",
      ].join("\n")
    );
    expect(said()).toContain("NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY");
    expect(said()).toContain("another value");
  });

  it("changes nothing the second time", async () => {
    project(nextApp);
    await main([KEY], io());
    const env = read(".env.local");
    output = [];
    expect(await main([KEY], io())).toBe(0);
    expect(read(".env.local")).toBe(env);
    expect(said()).not.toContain("  add ");
  });

  it("shows a person the list and asks first", async () => {
    project(nextApp);
    expect(await main([KEY], io(person("n")))).toBe(1);
    expect(asked[0]).toContain("Go on?");
    expect(said()).toContain("app/(sentinelauth)/login/page.tsx");
    expect(has("app/(sentinelauth)")).toBe(false);
    expect(commands).toEqual([]);
    expect(await main([KEY], io(person("y")))).toBe(0);
    expect(has("app/(sentinelauth)")).toBe(true);
    expect(await main([KEY, "--yes"], io(person()))).toBe(0);
  });

  it.each([
    [{ "pnpm-lock.yaml": "" }, "pnpm add "],
    [{ "yarn.lock": "" }, "yarn add "],
    [{ "bun.lock": "" }, "bun add "],
    [{ "package-lock.json": "" }, "npm install "],
  ])(
    "installs with the project's own package manager: %o",
    async (lock, to) => {
      project({ ...nextApp, ...lock });
      await main([KEY], io());
      expect(commands[0].startsWith(to)).toBe(true);
    }
  );
});

describe("projects that need care", () => {
  it("doesn't cover dashboard pages that are there", async () => {
    project({ ...nextApp, "app/dashboard/orders/page.tsx": "" });
    await main([KEY], io());
    expect(readdirSync(join(root, "app/dashboard"))).toEqual(["orders"]);
  });

  it("adds no second provider once the app has one", async () => {
    project({ ...nextApp, "app/layout.tsx": "<SentinelAuthProvider>" });
    await main([KEY], io());
    expect(has("app/(sentinelauth)/layout.tsx")).toBe(false);
    expect(has("app/(sentinelauth)/login/page.tsx")).toBe(true);
    expect(read("SENTINELAUTH.md")).not.toContain("provider around");
  });

  it("names another sign-in, for the assistant to ask about", async () => {
    project({
      ...nextApp,
      "package.json": { dependencies: { next: "15", "next-auth": "5" } },
    });
    await main([KEY], io());
    expect(read("SENTINELAUTH.md")).toContain("already uses `next-auth`");
  });

  it("asks the API about the port the project uses", async () => {
    project({
      ...nextApp,
      "package.json": {
        ...nextApp["package.json"],
        scripts: { dev: "next dev --turbopack -p 4100" },
      },
    });
    await main([KEY], io());
    expect(requests[0].headers.Origin).toBe("http://localhost:4100");
  });

  it("finds the lock file of a monorepo", async () => {
    project({ ".git/HEAD": "", "pnpm-lock.yaml": "" });
    for (const [path, content] of Object.entries(nextApp)) {
      project({ [`apps/web/${path}`]: content });
    }
    await main([KEY], io({ cwd: join(root, "apps/web") }));
    expect(commands[0]).toMatch(/^pnpm add /);
  });

  it("finishes a run that was cut off", async () => {
    project(nextApp);
    await main([KEY], io());
    rmSync(join(root, "app/(sentinelauth)/signup"), { recursive: true });
    rmSync(join(root, "app/(sentinelauth)/dashboard/layout.tsx"));
    await main([KEY], io());
    expect(has("app/(sentinelauth)/signup/page.tsx")).toBe(true);
    expect(has("app/(sentinelauth)/dashboard/layout.tsx")).toBe(true);
  });
});

describe("other projects", () => {
  it("React with Vite: settings and instructions, on Vite's address", async () => {
    project({
      "package.json": {
        dependencies: { react: "^18.2.0" },
        devDependencies: { vite: "^6" },
      },
    });
    await main([KEY], io());
    expect(requests[0].headers.Origin).toBe("http://localhost:5173");
    expect(read(".env.local")).toContain(
      `VITE_SENTINEL_PUBLISHABLE_KEY=${KEY}`
    );
    expect(commands[0]).toMatch(/^npm install @sentinelauth\/react@\S+$/);
    const guide = read("SENTINELAUTH.md");
    expect(guide).toContain("import.meta.env.VITE_SENTINEL_PUBLISHABLE_KEY");
    expect(guide).not.toContain("process.env.NEXT_PUBLIC");
  });

  it("without React: the plain SDK, with the values in the guide", async () => {
    project({ "package.json": { dependencies: { vue: "3" } } });
    await main([KEY], io());
    expect(commands[0]).toMatch(/^npm install @sentinelauth\/sdk@\S+$/);
    expect(read("SENTINELAUTH.md")).toContain("<sentinel-auth-flow>");
    expect(read("SENTINELAUTH.md")).toContain(KEY);
    expect(has(".env.local")).toBe(false);
  });

  it.each([
    ["React Native", { dependencies: { expo: "52", react: "18" } }, "browser"],
    ["old React", { dependencies: { react: "^17.0.2" } }, "React 18"],
    ["a workspace root", { workspaces: ["apps/*"] }, "folder of the app"],
  ])("stops at %s with the reason", async (_what, pkg, reason) => {
    project({ "package.json": pkg });
    expect(await main([KEY], io())).toBe(1);
    expect(said()).toContain(reason);
    expect(readdirSync(root)).toEqual(["package.json"]);
  });
});

describe("the customer's AI assistant", () => {
  it("gets a prompt that points to the instructions", async () => {
    project(nextApp);
    await main([KEY], io());
    expect(said()).toContain("Read SENTINELAUTH.md and finish the setup.");
  });

  it("is told what it must not do", async () => {
    project(nextApp);
    await main([KEY], io());
    const guide = read("SENTINELAUTH.md");
    expect(guide).toMatch(/never.*sk_/i);
    expect(guide).toContain("RequireAuth");
    expect(guide).toContain("jwtVerify");
    expect(guide).toMatch(/ask .* before/i);
    expect(guide).not.toContain("pk_your_key");
    expect(guide).not.toContain("your-tenant-id");
  });

  it("starts only if the person says so", async () => {
    project(nextApp);
    const claude = { has: (name: string) => name === "claude" };
    await main([KEY], io({ ...person("y", "n"), ...claude }));
    expect(asked[1]).toContain("Claude Code");
    expect(commands.some((c) => c.startsWith("claude"))).toBe(false);
    await main([KEY], io({ ...person("y", "y"), ...claude }));
    expect(commands.at(-1)).toBe(
      "claude Read SENTINELAUTH.md and finish the setup."
    );
  });

  it("isn't started by another assistant", async () => {
    project(nextApp);
    await main([KEY], io({ has: () => true }));
    expect(commands).toHaveLength(1);
  });
});

describe("the command the website and the dashboard show", () => {
  // They also know the API by addresses that only work for themselves.
  const shown = async (...args: [string, string?]) => {
    vi.resetModules();
    vi.stubEnv("API_INTERNAL_URL", "http://api:3000");
    vi.stubEnv(
      "NEXT_PUBLIC_API_URL",
      "https://dashboard.sentinelauth.org/_api"
    );
    const { setupCommand } =
      await import("../../../dashboard/lib/setup-command");
    vi.unstubAllEnvs();
    return setupCommand(...args);
  };

  it("needs no address for our own server", async () => {
    const plain = `npm create sentinelauth@latest ${KEY}`;
    expect(await shown(KEY)).toBe(plain);
    expect(
      await shown(
        KEY,
        "https://api.sentinelauth.org/tenants/t1/.well-known/jwks.json"
      )
    ).toBe(plain);
  });

  it("names the public address of someone else's", async () => {
    expect(
      await shown(KEY, "https://auth.acme.com/tenants/t1/.well-known/jwks.json")
    ).toBe(
      `npm create sentinelauth@latest ${KEY} -- --api https://auth.acme.com`
    );
  });
});
