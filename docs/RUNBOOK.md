# Operations Runbook (Single-VPS Docker Compose)

## 1. Initial VPS Install

Prerequisites: Ubuntu/Debian VPS with Docker Engine + Docker Compose plugin, and a DNS `A` record pointing `DOMAIN` to the VPS IP (ports 80 and 443 open).

```bash
git clone <repo-url> pos-inventory
cd pos-inventory

cat > .env << 'EOF'
DOMAIN=pos.yourdomain.com
POSTGRES_USER=pos_user
POSTGRES_PASSWORD=<generate-32-char-random-password>
POSTGRES_DB=pos_inventory
JWT_SECRET=<generate-64-char-random-secret>
ACCESS_TOKEN_TTL_SECONDS=900
REFRESH_TOKEN_TTL_DAYS=7
EOF

docker compose -f docker-compose.prod.yml up -d --build
```

Verify health & readiness:

```bash
curl -fsS https://pos.yourdomain.com/health
curl -fsS https://pos.yourdomain.com/ready
```

Caddy automatically provisions and renews Let's Encrypt TLS certificates for `DOMAIN`.

## 2. Database Migrations

SQL migrations in `apps/server/src/db/migrations.ts` are tracked in `schema_migrations` and run automatically and idempotently on server startup before traffic is served.

## 3. Updating the Application

1. Take a pre-update backup: `./scripts/backup-postgres.sh`
2. Pull new code and rebuild:
   ```bash
   git pull
   docker compose -f docker-compose.prod.yml up -d --build app
   ```
3. Verify `/health` and `/ready` return `200 OK`.

## 4. Automated Nightly Backups

Add a cron job (`crontab -e`) on the VPS:

```cron
0 2 * * * cd /path/to/pos-inventory && ./scripts/backup-postgres.sh >> /var/log/pos-backup.log 2>&1
```

Sync `./backups/` off-host (e.g. `rclone` to S3/Backblaze B2) for disaster recovery.

## 5. Restoring a Backup Into a Clean Database

```bash
docker compose -f docker-compose.prod.yml stop app
docker compose -f docker-compose.prod.yml exec -T postgres \
  psql -U pos_user -d postgres -c "DROP DATABASE IF EXISTS pos_inventory; CREATE DATABASE pos_inventory;"
./scripts/restore-postgres.sh ./backups/pos_inventory_YYYYMMDDTHHMMSSZ.sql.gz
docker compose -f docker-compose.prod.yml start app
```

## 6. Rotating Secrets (`JWT_SECRET` / `POSTGRES_PASSWORD`)

- **JWT_SECRET:** Update `JWT_SECRET` in `.env` and restart `app` (`docker compose -f docker-compose.prod.yml up -d app`). Existing access tokens expire immediately and clients transparently refresh via refresh tokens.
- **POSTGRES_PASSWORD:** Run `ALTER USER pos_user WITH PASSWORD '<new>';` in Postgres, update `.env`, and recreate `app`.
