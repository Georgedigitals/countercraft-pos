#!/usr/bin/env bash
set -euo pipefail

# Restore a gzipped PostgreSQL backup into a clean database
if [ $# -lt 1 ]; then
  echo "Usage: $0 <path-to-backup.sql.gz>"
  exit 1
fi

BACKUP_FILE="$1"
if [ ! -f "${BACKUP_FILE}" ]; then
  echo "Backup file not found: ${BACKUP_FILE}"
  exit 1
fi

echo "Restoring ${BACKUP_FILE} into PostgreSQL..."
gunzip -c "${BACKUP_FILE}" | docker compose -f docker-compose.prod.yml exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-pos_user}" -d "${POSTGRES_DB:-pos_inventory}"

echo "Restore complete. Verify /health and /ready endpoints."
