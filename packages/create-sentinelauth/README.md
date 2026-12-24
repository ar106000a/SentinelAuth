# create-sentinelauth

Adds [SentinelAuth](https://sentinelauth.org) sign-in to your app with one command:
sign-up, sign-in with a risk check, password reset, two-factor authentication, a
protected page, and a backend route that checks who is calling.

```bash
npm create sentinelauth@latest pk_your_key
```

Your publishable key (`pk_…`) is in the
[dashboard](https://dashboard.sentinelauth.org/app/api-keys), which shows this command
with the key filled in. The command never needs your secret key.

## In an empty folder

You get a Next.js app (App Router, TypeScript) with all the pages, ready to start.
Add a name to create the folder too:

```bash
npm create sentinelauth@latest pk_your_key my-app
```

## In your own project

It shows what it will do and asks first. Then it

- installs the package,
- adds your settings to `.env.local` (Next.js and Vite),
- adds the pages you don't have yet, in `app/(sentinelauth)/` (Next.js),
- writes `SENTINELAUTH.md`: what is left to do, for your AI assistant or for you.

It never changes or replaces your code.

| Your project                          | What it does                                  |
| ------------------------------------- | --------------------------------------------- |
| Next.js, App Router                   | Everything above. The pages work right away.  |
| Next.js, Pages Router; React and Vite | Package, settings, instructions with the code |
| Vue, Svelte, Angular, plain pages     | Package, instructions with the code           |
| React Native, React 17 and older      | Not supported                                 |

## With an AI assistant

Give Claude Code, Cursor or another assistant this, with your key:

> Run "npm create sentinelauth@latest pk_your_key" in this project, then do what
> SENTINELAUTH.md says.

Without a terminal to ask in, the command doesn't wait for an answer: it adds the
files and lists them. Your code isn't sent to us. The command makes one request to our
API, to check that your key works from your app's address.

## Options

npm needs `--` before options: `npm create sentinelauth@latest pk_your_key -- --yes`.

| Option            | Meaning                                      |
| ----------------- | -------------------------------------------- |
| `--yes`           | Don't ask before adding files                |
| `--api <address>` | Your own SentinelAuth server instead of ours |
| `--help`          | Show the help                                |

Needs Node 20 or later. To do the same by hand, follow the
[quickstart](https://sentinelauth.org/quickstart).
