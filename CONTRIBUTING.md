# Contributing to SentinelAuth

Thanks for helping. This guide covers how work moves through the repository,
how to set up, and the conventions every change follows. SentinelAuth is an
authentication service, so a few security rules near the end are not optional.

## Branches

| Branch                | Purpose                                                                             | Who merges into it               |
| --------------------- | ----------------------------------------------------------------------------------- | -------------------------------- |
| `main`                | Released code. Protected: changes arrive only through a pull request with green CI. | Maintainers, from `staging`      |
| `staging`             | Integration branch. Every contribution lands here first and is tested together.     | Maintainers, from topic branches |
| `<type>/<short-name>` | Your work, one concern per branch, cut from `staging`.                              | Nobody: delete it after merge    |

Name topic branches with the same types as commits, in kebab-case:
`feat/passkey-login`, `fix/mfa-timeout`, `docs/deploy-aws`, `chore/bump-next`.

### The flow

1. Update and branch from `staging`:
   ```bash
   git switch staging && git pull
   git switch -c feat/short-name
   ```
2. Commit in small, working steps (see [Commits](#commits)).
3. Before pushing, run the [checks](#before-you-open-a-pull-request).
4. Open a pull request **into `staging`** and fill in the template.
5. A maintainer reviews it. It merges with **Squash and merge**, so `staging`
   gets one commit per change, titled like a commit message.
6. To release, a maintainer opens a pull request from `staging` into `main`
   and merges it with **Create a merge commit**. Never squash that one:
   squashing makes `staging` and `main` diverge.

Keep your branch current with `git rebase staging` (or merge `staging` into
it) rather than letting it fall far behind. Never force-push `staging` or
`main`.

## Setup

You need Node.js 22, pnpm 10, Python 3.11 or later and Docker.

```bash
git clone https://github.com/ar106000a/SentinelAuth.git
cd SentinelAuth
./scripts/setup-local.sh
```

The script is safe to re-run. It creates `.env` with generated secrets, starts
Postgres and Redis, builds the shared packages, sets up the database with
row-level security, trains the AI model and creates demo accounts.
[docs/viva.md](docs/viva.md) shows how to start each service and walks through
a demo.

## Before you open a pull request

Run what CI runs. All of it must pass.

```bash
pnpm lint                 # ESLint, every package
pnpm format:check         # Prettier (pnpm format fixes it)
pnpm -r typecheck         # TypeScript, every package
pnpm --filter @sentinelauth/api test        # needs Postgres and Redis running
pnpm --filter @sentinelauth/sdk test
pnpm --filter @sentinelauth/react test
cd ai && python model/train.py && pytest tests/ -q
```

CI runs four jobs: `Linting full repo`, `Lint, Typecheck & Test` (API),
`sdk-test` (SDK, React, typecheck, dashboard and reference-app builds) and
`ai-test`. Their names are the status checks `main` requires, so rename a job
only together with the branch ruleset.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <what changed, imperative, lower case>

Why the change was needed and anything a reviewer should know.
```

- **Types:** `feat`, `fix`, `docs`, `style` (formatting only), `refactor`,
  `perf`, `test`, `build`, `ci`, `chore`.
- **Scopes:** `api`, `ai`, `sdk`, `react`, `types`, `dashboard`,
  `reference-app`, `deploy`, `db`, `ci`.
- One logical change per commit. Formatting-only changes go in their own
  `style:` commit.
- Mark breaking changes with `!` (`feat(sdk)!: ...`) and a `BREAKING CHANGE:`
  line in the body.

## Code conventions

### Everywhere

- TypeScript in strict mode. Avoid `any`; if you need a type escape, explain it
  in a comment next to it.
- Prettier formats, ESLint catches bugs. Don't hand-format against Prettier.
  `.editorconfig` sets the basics for any editor.
- Comments explain _why_, not what the next line does.
- Every new endpoint, service, component or bug fix comes with a test. A bug
  fix's test should fail without the fix.
- No commented-out code, debug `console.log` or stray scratch files in a
  commit. `*.diff`, `*.patch` and `.DS_Store` are ignored for a reason.

### File names

| Where                                           | Style                                                | Example                                                       |
| ----------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------- |
| `api/src` services, validators, middleware, lib | kebab-case with a role suffix                        | `tenant-settings.service.ts`, `audit-log.validator.ts`        |
| API tests                                       | `api/src/tests/<area>.test.ts`                       | `mfa-login.test.ts`                                           |
| SDK modules and web components                  | kebab-case                                           | `session-manager.ts`, `password-reset-flow.ts`                |
| React components                                | PascalCase, test next to it                          | `SentinelAuthLoginFlow.tsx`, `SentinelAuthLoginFlow.test.tsx` |
| React hooks                                     | camelCase starting with `use`                        | `useSentinelAuth.ts`                                          |
| Dashboard and reference-app components          | PascalCase; `lib/` files kebab-case                  | `AuditLogTable.tsx`, `audit-log-format.ts`                    |
| Python (`ai/`)                                  | snake_case, PEP 8                                    | `features.py`, `train.py`                                     |
| Root documents                                  | Upper case, standard names only                      | `README.md`, `CONTRIBUTING.md`, `CHANGELOG.md`                |
| Package technical notes                         | `<PACKAGE>_IMPLEMENTATION_DETAILS.md` in the package | `api/API_IMPLEMENTATION_DETAILS.md`                           |
| Other documents                                 | `docs/`, lower-case kebab-case                       | `docs/viva.md`, `docs/final-documentation.docx`               |

Old notes that only record how something was built go in `docs/history/`.

### Core API (`api/`)

- **Routes stay thin.** A route parses input with a Zod schema from
  `validators/`, calls a service and returns `successResponse(...)`. Business
  logic lives in `services/`.
- **Tenant data goes through `withTenant()`.** It sets the row-level-security
  context. The admin pool is only for the few operations that run before the
  tenant is known.
- **Errors** are thrown as `AppError` subclasses (`ValidationError`,
  `AuthenticationError`, `ConflictError`, ...). The error handler turns them
  into the standard envelope; never leak stack traces or SQL.
- **Security events** (sign-ins, MFA, key and settings changes, detections) are
  written to `risk_logs`, with the event type in `snake_case`.
- **Authentication responses don't reveal** whether an email exists or which
  factor failed.

### Database changes

1. Change the schema in `api/src/db/schema/`.
2. Generate the migration: `pnpm --filter @sentinelauth/api db:generate`.
3. Commit the generated SQL and `meta/` files together. Never edit a migration
   that has already been merged; write a new one.
4. Any new tenant-scoped table needs an RLS policy. The API refuses to start
   if a tenant table is missing one.

### SDK and React packages

- They are published packages: changing a public method, prop, event or
  component is a public API change. Update the package README and
  `CHANGELOG.md`, and flag breaking changes.
- Keep the SDK free of framework code. React-specific code belongs in
  `packages/react`.

## Security rules

- **Never commit secrets.** That means `.env` files, API keys, private keys,
  passwords, OAuth tokens and database dumps. Add new settings to the matching
  `.env.example` with an empty or obviously fake value.
- Test accounts and their passwords live only in git-ignored files
  (`.demo-credentials`, `reference-app/.env.local`).
- Don't weaken rate limits, RLS, password hashing, token lifetimes or CORS
  checks without saying so plainly in the pull request.
- Found a vulnerability? Don't open a public issue; follow
  [SECURITY.md](SECURITY.md).

## Documentation and changelog

- Add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) for anything
  a user or integrator would notice.
- If you change behaviour that a README, an `*_IMPLEMENTATION_DETAILS.md` file
  or `deploy/README.md` describes, update it in the same pull request.

## Reviews

Reviewers check, in order: correctness and security, tests, then readability.
Answer every comment, by changing the code or explaining why not, and
resolve the thread when it's settled. Small pull requests get reviewed faster.
