#!/usr/bin/env bash
# One-shot local setup for SentinelAuth (macOS / Linux).
#
#   ./scripts/setup-local.sh
#
# Safe to re-run. It never overwrites an existing .env or reference-app/.env.local.
#   1. checks tools (Node 20+, pnpm, Docker, Python 3.11+)
#   2. creates .env with freshly generated secrets (console email)
#   3. starts Postgres and Redis (docker compose)
#   4. installs dependencies and builds the shared packages
#   5. migrates the database, creates the app role, enables row-level security
#   6. creates the AI engine's virtualenv and trains the risk model
#   7. creates demo accounts and writes reference-app/.env.local
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || fail "$1 is required: $2"; }

bold "1/7 Checking tools"
need node "install Node.js 20+ (https://nodejs.org)"
need docker "install Docker Desktop (https://docker.com) and start it"
need openssl "install OpenSSL"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || fail "Node.js 20+ required (found $(node -v))"
if ! command -v pnpm >/dev/null 2>&1; then
  echo "pnpm not found; enabling it through corepack"
  corepack enable || fail "run: npm install -g pnpm"
fi
PYTHON="$(command -v python3.13 || command -v python3.12 || command -v python3.11 || command -v python3 || true)"
[ -n "$PYTHON" ] || fail "Python 3.11+ is required for the AI engine"
"$PYTHON" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' \
  || fail "Python 3.11+ required (found $("$PYTHON" --version))"
docker info >/dev/null 2>&1 || fail "Docker is installed but not running. Start Docker Desktop and re-run."
echo "✓ node $(node -v), pnpm $(pnpm -v), $("$PYTHON" --version), docker running"

bold "2/7 Environment (.env)"
if [ -f .env ]; then
  echo "• .env exists; leaving it as is"
else
  cp .env.example .env
  set_secret() { # name value
    local tmp; tmp="$(mktemp)"
    sed "s|^$1=.*|$1=$2|" .env > "$tmp" && mv "$tmp" .env
  }
  set_secret MASTER_ENCRYPTION_KEY "$(openssl rand -hex 32)"
  set_secret REFRESH_SUCCESSOR_ENC_KEY "$(openssl rand -hex 32)"
  set_secret JWT_REFRESH_SECRET "$(openssl rand -hex 64)"
  set_secret COOKIE_SECRET "$(openssl rand -hex 64)"
  chmod 600 .env
  echo "✓ Created .env with generated secrets (EMAIL_TRANSPORT=console: codes print in the API log)"
fi

bold "3/7 Postgres and Redis"
docker compose up -d postgres redis
printf "Waiting for Postgres"
for _ in $(seq 1 60); do
  if docker compose exec -T postgres pg_isready -U sentinel -d sentinelauth >/dev/null 2>&1; then break; fi
  printf "."; sleep 1
done
docker compose exec -T postgres pg_isready -U sentinel -d sentinelauth >/dev/null 2>&1 || fail "Postgres did not start"
echo " ✓"

bold "4/7 Dependencies and shared packages"
pnpm install
pnpm --filter @sentinelauth/types build
pnpm --filter @sentinelauth/sdk build
pnpm --filter @sentinelauth/react build

bold "5/7 Database"
pnpm --filter @sentinelauth/api db:setup

bold "6/7 AI engine"
if [ ! -x ai/.venv/bin/python ]; then
  "$PYTHON" -m venv ai/.venv
fi
ai/.venv/bin/pip install --quiet --upgrade pip
ai/.venv/bin/pip install --quiet -r ai/requirements.txt
(cd ai && .venv/bin/python model/train.py 2>&1 | grep -E "AUC|FPR|FNR|Model saved" || true)
[ -s ai/model/sentinel.ubj ] || fail "Model training failed: run (cd ai && .venv/bin/python model/train.py)"
echo "✓ Model trained (ai/model/sentinel.ubj)"

bold "7/7 Demo accounts"
pnpm --filter @sentinelauth/api db:seed-demo

bold "Done. Start everything (four terminals, or see docs/viva.md):"
cat <<'EOF'
  cd ai && .venv/bin/uvicorn main:app --port 8000 --reload   # AI engine   :8000
  pnpm --filter @sentinelauth/api dev                          # API         :3000
  pnpm --filter @sentinelauth/dashboard dev                    # Dashboard   :3001
  pnpm --filter reference-app dev                              # Ledgerline  :3002

Demo sign-in details: .demo-credentials (gitignored).
One-time codes appear in the API terminal while EMAIL_TRANSPORT=console.
EOF
