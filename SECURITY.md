# Security policy

SentinelAuth handles passwords, tokens and personal data, so security reports
get priority.

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately through GitHub:
**Security → Report a vulnerability** on this repository, or by email to the
address in <https://sentinelauth.org/.well-known/security.txt>. Include:

- what is affected (API endpoint, SDK method, dashboard page, deployment file),
- how to reproduce it, and
- what an attacker could do with it.

You should get a reply within a few days. Please give us reasonable time to
fix the issue before disclosing it.

## Supported versions

Only the latest code on `main` and the latest published `@sentinelauth/sdk`
and `@sentinelauth/react` releases receive fixes.

## Scope

In scope: the Core API, AI engine, SDK, React bindings, dashboard and the
deployment files in this repository. Findings that need access to a tenant's
own secret API key, or that only affect the demo reference app's sample data,
are usually out of scope.
