#!/usr/bin/env bash
set -euo pipefail

# Clone or update the app, install dependencies, build, migrate SQLite, and start PM2.
# Run as the app user, not root:
#   REPO_URL=git@github.com:you/trading-bot.git bash deploy/oracle/deploy-app.sh

APP_DIR="${APP_DIR:-/opt/tradebot/app}"
BRANCH="${BRANCH:-main}"
REPO_URL="${REPO_URL:-}"

if [[ "$(id -u)" -eq 0 ]]; then
  echo "Do not run this script as root. Use the tradebot app user." >&2
  exit 1
fi

if [[ -z "${REPO_URL}" && ! -d "${APP_DIR}/.git" ]]; then
  echo "REPO_URL is required for the first deploy." >&2
  exit 1
fi

mkdir -p "$(dirname "${APP_DIR}")"

if [[ ! -d "${APP_DIR}/.git" ]]; then
  echo "[deploy-app] cloning ${REPO_URL} (${BRANCH}) into ${APP_DIR}"
  git clone --branch "${BRANCH}" "${REPO_URL}" "${APP_DIR}"
else
  echo "[deploy-app] updating existing checkout in ${APP_DIR}"
  git -C "${APP_DIR}" fetch origin
  git -C "${APP_DIR}" checkout "${BRANCH}"
  git -C "${APP_DIR}" pull --ff-only origin "${BRANCH}"
fi

cd "${APP_DIR}"
mkdir -p data logs

if [[ ! -f .env ]]; then
  cp deploy/oracle/app.env.example .env
  cat <<EOF
[deploy-app] Created ${APP_DIR}/.env from deploy/oracle/app.env.example.
[deploy-app] Edit .env with Alpaca/Finnhub keys and safe trading settings, then run this script again.
EOF
  exit 2
fi

echo "[deploy-app] installing npm dependencies"
npm ci

echo "[deploy-app] applying SQLite schema"
npm run db:push

echo "[deploy-app] typecheck + production frontend build"
npm run check
npm run build

echo "[deploy-app] starting/reloading PM2"
pm2 startOrReload ecosystem.config.cjs --update-env
pm2 save

cat <<EOF

[deploy-app] complete

Useful commands:
  pm2 status
  pm2 logs trading-bot --lines 100
  curl -fsS http://127.0.0.1:5000/api/health
EOF
