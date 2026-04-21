#!/usr/bin/env bash
set -euo pipefail

# Bootstrap a fresh Oracle Cloud Ubuntu VM for TradeBot AI.
# Run as root:
#   sudo bash deploy/oracle/bootstrap-ubuntu.sh

APP_USER="${APP_USER:-tradebot}"
APP_PARENT_DIR="${APP_PARENT_DIR:-/opt/tradebot}"
NODE_MAJOR="${NODE_MAJOR:-20}"
TIMEZONE="${TIMEZONE:-America/Toronto}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this script with sudo/root." >&2
  exit 1
fi

echo "[oracle-bootstrap] timezone=${TIMEZONE}"
timedatectl set-timezone "${TIMEZONE}" || true

echo "[oracle-bootstrap] installing base packages"
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y \
  ca-certificates \
  curl \
  gnupg \
  git \
  build-essential \
  python3 \
  make \
  g++ \
  nginx \
  certbot \
  python3-certbot-nginx \
  sqlite3 \
  ufw \
  logrotate

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/^v//' | cut -d. -f1)" -lt "${NODE_MAJOR}" ]]; then
  echo "[oracle-bootstrap] installing Node.js ${NODE_MAJOR}.x"
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
fi

echo "[oracle-bootstrap] node=$(node -v) npm=$(npm -v)"
npm install -g pm2

if ! id -u "${APP_USER}" >/dev/null 2>&1; then
  echo "[oracle-bootstrap] creating app user ${APP_USER}"
  adduser --disabled-password --gecos "" --shell /bin/bash "${APP_USER}"
fi

mkdir -p "${APP_PARENT_DIR}" /var/backups/tradebot
chown -R "${APP_USER}:${APP_USER}" "${APP_PARENT_DIR}" /var/backups/tradebot

echo "[oracle-bootstrap] enabling nginx and firewall"
systemctl enable --now nginx
ufw allow OpenSSH
ufw allow "Nginx Full"
ufw --force enable

cat <<EOF

[oracle-bootstrap] complete

Next:
  1. Switch to the app user:
       sudo su - ${APP_USER}

  2. Clone/deploy the app:
       REPO_URL=<your-git-url> bash /path/to/trading-bot/deploy/oracle/deploy-app.sh

  3. Configure nginx with deploy/oracle/nginx-tradebot.conf.template.
EOF
