#!/usr/bin/env bash
set -euo pipefail

# Safe SQLite backup using sqlite3 .backup.
# Intended for cron on the Oracle VM.

APP_DIR="${APP_DIR:-/opt/tradebot/app}"
ENV_FILE="${ENV_FILE:-${APP_DIR}/.env}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/tradebot}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

DB_PATH="${SQLITE_PATH:-data/trading-agent.db}"
if [[ "${DB_PATH}" == file:* ]]; then
  DB_PATH="${DB_PATH#file:}"
fi
if [[ "${DB_PATH}" != /* ]]; then
  DB_PATH="${APP_DIR}/${DB_PATH}"
fi

if [[ ! -f "${DB_PATH}" ]]; then
  echo "[backup-sqlite] database not found: ${DB_PATH}" >&2
  exit 1
fi

mkdir -p "${BACKUP_DIR}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${BACKUP_DIR}/trading-agent-${STAMP}.db"

sqlite3 "${DB_PATH}" ".backup '${OUT}'"
gzip -f "${OUT}"
find "${BACKUP_DIR}" -name "trading-agent-*.db.gz" -mtime "+${RETENTION_DAYS}" -delete

echo "[backup-sqlite] wrote ${OUT}.gz"
