#!/usr/bin/env bash
set -euo pipefail

# Nightly PostgreSQL backup with 14-day retention
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/pos_inventory_${TIMESTAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"

docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U "${POSTGRES_USER:-pos_user}" "${POSTGRES_DB:-pos_inventory}" \
  | gzip > "${OUT_FILE}"

echo "Backup written to ${OUT_FILE}"

find "${BACKUP_DIR}" -name "pos_inventory_*.sql.gz" -type f -mtime +"${RETENTION_DAYS}" -delete
echo "Pruned backups older than ${RETENTION_DAYS} days"
