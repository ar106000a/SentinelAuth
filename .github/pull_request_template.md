## What and why

<!-- What does this change, and why is it needed? Link the issue if there is one. -->

## How it was tested

<!-- Tests added or changed, and anything you checked by hand. -->

## Checklist

- [ ] Targets `staging` (only release pull requests target `main`)
- [ ] `pnpm lint`, `pnpm format:check` and `pnpm -r typecheck` pass
- [ ] Tests added or updated, and the affected suites pass
- [ ] No secrets, `.env` files or credentials in the diff
- [ ] Database changes come with a generated migration (and an RLS policy for new tenant tables)
- [ ] Public SDK/React changes: README and `CHANGELOG.md` updated; breaking changes marked
- [ ] Docs updated where behaviour changed
