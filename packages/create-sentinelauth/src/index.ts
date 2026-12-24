#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { main, type Io } from "./cli";

const windows = process.platform === "win32";
const person = process.stdin.isTTY && process.stdout.isTTY;

const io: Io = {
  cwd: process.cwd(),
  env: process.env,
  fetch: (url, init) => fetch(url, init),
  print: (line = "") => console.log(line),
  ask: person
    ? async (question) => {
        const terminal = createInterface(process.stdin, process.stdout);
        let answered = false;
        // Ctrl-C, or the end of the input: stop, don't take it for a yes.
        terminal.on("close", () => {
          if (!answered) process.exit(130);
        });
        const answer = await terminal.question(question);
        answered = true;
        terminal.close();
        return answer;
      }
    : null,
  run: (command, args, cwd) =>
    // On Windows npm and the assistants are .cmd files, which need a shell,
    // and a shell needs quotes around spaces.
    spawnSync(
      command,
      windows ? args.map((a) => (a.includes(" ") ? `"${a}"` : a)) : args,
      { cwd, stdio: "inherit", shell: windows }
    ).status ?? 1,
  has: (command) =>
    (process.env.PATH ?? "")
      .split(delimiter)
      .some((folder) =>
        existsSync(join(folder, windows ? `${command}.cmd` : command))
      ),
};

try {
  process.exitCode = await main(process.argv.slice(2), io);
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
