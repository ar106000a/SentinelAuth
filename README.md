<div align="center">

# 🛡️ SentinelAuth

### AI-Powered, Multi-Tenant Authentication-as-a-Service

_Every login is scored in real time. MFA adapts to actual risk, not a checkbox._

**[Website](https://sentinelauth.org)** • **[Live demo](https://demo.sentinelauth.org)** • **[Documentation](https://docs.sentinelauth.org)** • **[npm](https://www.npmjs.com/package/@sentinelauth/react)**

[![CI](https://img.shields.io/badge/CI-passing-brightgreen?style=flat-square)](.github/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](#license)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Python](https://img.shields.io/badge/Python-3.14-3776AB?style=flat-square&logo=python&logoColor=white)](https://www.python.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?style=flat-square&logo=redis&logoColor=white)](https://redis.io/)

[Overview](#-overview) • [Why SentinelAuth](#-why-sentinelauth) • [Architecture](#-architecture) • [Tech Stack](#-tech-stack) • [Project Structure](#-project-structure) • [Contributing](#-contributing) • [Roadmap](#-roadmap)

</div>

---

## 📖 Overview

**SentinelAuth** is a multi-tenant Authentication-as-a-Service platform that goes beyond password hashing and JWTs. Every login attempt is passed through a real-time **XGBoost risk engine**, evaluated against behavioral signals — device fingerprint, geolocation, login velocity, time-of-day patterns — and the system decides, adaptively, whether that login needs a second factor at all.

No forced MFA on every sign-in. A model compares each login with what is _normal_ for that user and interrupts only when something looks off. A few firm rules catch clear attacks, such as a new browser after several wrong passwords. Users who turn on two-factor are always asked for their code.

Built from the ground up as a real product — not a proof of concept — with the intent to outlive its origins as a final year project.

---

## ✨ Why SentinelAuth

|                                          |                                                                                                                                                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 🧠 **Adaptive MFA**                      | Every login is scored. A code is asked for when the score crosses the limit you set, or when the signs of an attack are clear.                                                                                                 |
| 🌍 **Impossible Travel Detection**       | Haversine-distance geo-velocity calculation flags logins that would require faster-than-a-jet travel between sessions.                                                                                                         |
| 🔒 **Database-Level Tenant Isolation**   | Every tenant table has PostgreSQL Row-Level Security, and the API won't start without it. The main sign-in queries run under it, on top of their own tenant filter. Some dashboard and admin queries rely on the filter alone. |
| 🔑 **Per-Tenant Cryptography**           | Every tenant gets an independent RSA key pair for JWT signing. Private keys are AES-256-OCB encrypted at rest and never leave the platform.                                                                                    |
| 🕵️ **Active Threat Detection**           | Redis-backed credential stuffing detection (sliding window, IP-level) and login velocity anomaly detection (distributed account-targeting, account-level) — two independent, complementary detectors.                          |
| 🧩 **Drop-in, Themeable UI**             | Framework-agnostic Web Components (Shadow DOM + CSS custom properties) for login, registration, OTP, and MFA — restyle to match any brand without fighting encapsulation.                                                      |
| ⚛️ **First-Class React/Next.js Support** | A dedicated `@sentinelauth/react` wrapper — not just "technically works in React," but idiomatic hooks and components with SSR handled correctly out of the box.                                                               |
| 🔄 **Dual Refresh Token Transport**      | Supports both HttpOnly cookies for first-party domains and body/storage transport with family rotation, grace-window recovery, and cross-tab Web Locks synchronization for cross-origin SPAs.                                  |
| 🛡️ **Compromised Password Prevention**   | Have I Been Pwned integration via k-anonymity — checked at registration and every password change, without ever transmitting the real password or full hash.                                                                   |

Refresh-token transport is selected by tenant settings and reconciled by the
SDK; applications should not set a client-side `tokenTransport` option. The
React provider's former `tokenTransport` prop and `useSentinelAuth()` property
were removed in this breaking change. See the [React integration guide](./packages/react/README.md)
and [SDK implementation details](./sdk/SDK_IMPLEMENTATION_DETAILS.md) for the
current API and migration guidance.

---

## 🏗️ Architecture

```
┌─────────────────┐        ┌──────────────────┐        ┌─────────────────┐
│   Client Apps    │        │    Core API       │        │   AI Risk Engine │
│  (Web/Mobile)     │───────▶│  Hono · TypeScript │───────▶│  FastAPI · XGBoost│
│  via SDK/React     │  HTTPS │                    │  HTTP   │                   │
└─────────────────┘        └─────────┬─────────┘        └─────────────────┘
                                       │
                     ┌─────────────────┼─────────────────┐
                     ▼                                     ▼
             ┌──────────────┐                     ┌──────────────┐
             │  PostgreSQL 15 │                     │    Redis 7    │
             │  Drizzle ORM +  │                     │  Rate limiting,│
             │  Row-Level Sec. │                     │  threat signals │
             └──────────────┘                     └──────────────┘
```

**Design principles that shaped every decision:**

- **Security by default** — Argon2id password hashing, hashed-not-raw token storage, RLS on every tenant table, no configuration required to be secure.
- **Fail-open, deliberately** — Every optional risk signal (HIBP, AI engine, GeoIP, device fingerprint) degrades to its most permissive value on failure. A third-party outage never locks a legitimate user out.
- **Defence in depth** — Queries filter by tenant in the application, and RLS policies in the database are a second layer under the main sign-in queries.
- **Append-only audit trail** — Every security-relevant event (logins, MFA triggers, key rotations, threat detections) is logged immutably, with GDPR-compliant deletion that nullifies personal identifiers while preserving the audit record.

---

## 🧰 Tech Stack

<table>
<tr>
<td valign="top" width="33%">

**Core API**

- TypeScript · Hono
- Node.js 26
- Drizzle ORM
- PostgreSQL 15 (RLS)
- Redis 7 (ioredis)
- Argon2id · RS256 JWT
- Zod validation

</td>
<td valign="top" width="33%">

**AI Engine**

- Python 3.14 · FastAPI
- XGBoost
- scikit-learn · pandas
- Synthetic threat modeling
- Cyclical feature encoding

</td>
<td valign="top" width="33%">

**SDK & Frontend**

- Web Components (Shadow DOM)
- `@sentinelauth/react`
- FingerprintJS
- tsup (dual ESM/CJS)
- Next.js dashboard

</td>
</tr>
</table>

**Infrastructure:** Docker Compose · GitHub Actions CI · pnpm workspaces (Turborepo monorepo)

---

## 📁 Project Structure

```
SentinelAuth/
├── api/                  # Core authentication API (Hono, TypeScript)
│   └── src/
│       ├── routes/         # HTTP layer — parses requests, calls services
│       ├── services/        # Business logic — no HTTP context
│       ├── middleware/        # Auth, rate limiting, tenant context
│       ├── db/                  # Drizzle schema, RLS policies
│       └── tests/                 # Full test suite
├── ai/                    # AI risk-scoring microservice (FastAPI, XGBoost)
│   └── model/              # Training pipeline, synthetic dataset, evaluation
├── sdk/                    # Framework-agnostic client SDK + Web Components
│   └── src/components/       # Themeable, Shadow DOM login/OTP/MFA/register UI
├── packages/
│   ├── types/                # Shared TypeScript types across all packages
│   ├── react/                  # React wrapper (hooks + components)
│   ├── nextjs/                 # Sessions on the customer's own Next.js server
│   ├── expo/                   # Sign-in inside Expo and React Native apps
│   ├── node/                   # For backends: tokens, users, risk checks, webhooks
│   └── create-sentinelauth/    # The one-command setup
├── dashboard/               # Tenant management dashboard (Next.js)
├── docs-site/               # docs.sentinelauth.org (Starlight)
├── reference-app/           # Ledgerline, a complete demo app using the SDK
├── sample-app/              # Minimal integration test bed
├── deploy/                  # Production stack: compose file, Caddy, guide
├── scripts/                 # Local setup and demo seeding
└── docs/                    # Final documentation, demo guide, history
```

---

## 🤝 Contributing

SentinelAuth is a hosted platform — this repo isn't intended to be self-deployed by end users. If you'd like to contribute code, here's how to get a local development environment running.

### Prerequisites

- Node.js 22+ (26 recommended), pnpm 10, Python 3.11+, Docker Desktop

### Local setup (one command)

```bash
git clone https://github.com/ar106000a/SentinelAuth.git
cd SentinelAuth
./scripts/setup-local.sh
```

It creates `.env` with generated secrets, starts Postgres and Redis, installs
and builds everything, migrates the database with row-level security, trains
the AI model and creates demo accounts. **[docs/viva.md](docs/viva.md)** has the full
walkthrough: starting the services, the console/Gmail email switch, a demo
script and troubleshooting. Production: **[deploy/README.md](deploy/README.md)**
(Docker + Caddy, any host).

### Integrating SentinelAuth into an app

```bash
npm create sentinelauth@latest pk_your_key   # a new Next.js app, or your own project
```

[create-sentinelauth](packages/create-sentinelauth) adds the package, settings and
missing pages, and writes instructions for your AI assistant for the rest. Or by hand:

```bash
npm install @sentinelauth/react   # React / Next.js
npm install @sentinelauth/sdk     # any framework, Web Components
npm install @sentinelauth/node    # your Node backend
pip install sentinelauth          # Python: FastAPI, Flask, Django
dotnet add package SentinelAuth.AspNetCore
```

For Java there are [`sentinelauth` and a Spring Boot starter](packages/java).

The guides are at [docs.sentinelauth.org](https://docs.sentinelauth.org).
[reference-app](reference-app) (Ledgerline) is a
complete example.

### Contributing workflow

Branch from `staging`, open pull requests into `staging`, and keep CI green.
**[CONTRIBUTING.md](CONTRIBUTING.md)** covers the branch flow, the checks to
run, commit and file-naming conventions, and the security rules. Report
vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

---

## 🗺️ Roadmap

- [x] Multi-tenant core auth (registration, login, MFA, password reset)
- [x] PostgreSQL Row-Level Security tenant isolation
- [x] AI risk engine — adaptive MFA via XGBoost
- [x] GeoIP + impossible travel detection
- [x] Credential stuffing & login velocity anomaly detection
- [x] SDK — themeable Web Components for every end-user auth flow
- [x] `@sentinelauth/react` — hooks, auth guards and component wrappers
- [x] Tenant management dashboard (Next.js)
- [x] Docker images and a production stack behind Caddy
- [ ] Production deployment hardening (load testing, monitoring, backups)
- [ ] OAuth social login providers
- [ ] SAML/SSO for enterprise tenants

---

## 📄 License

[MIT](LICENSE)

This product includes GeoLite data created by MaxMind, available from
<https://www.maxmind.com>.

---

<div align="center">

_Built with an unreasonable amount of care for a final year project — and intended to outlive it._

</div>
