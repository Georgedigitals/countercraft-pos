import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite, type PgliteDatabase } from 'drizzle-orm/pglite';
import pg from 'pg';
import * as schema from './schema.js';
import { MIGRATIONS } from './migrations.js';

export type AppDb = NodePgDatabase<typeof schema> | PgliteDatabase<typeof schema>;

export interface DatabaseHandle {
  db: AppDb;
  close: () => Promise<void>;
}

async function runMigrationsRaw(
  execSql: (sql: string) => Promise<void>,
  queryApplied: () => Promise<Set<string>>,
  markApplied: (id: string) => Promise<void>,
) {
  await execSql(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const applied = await queryApplied();
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) continue;
    await execSql(migration.sql);
    await markApplied(migration.id);
  }
}

export async function createDatabase(databaseUrl: string): Promise<DatabaseHandle> {
  if (databaseUrl === 'pglite://memory' || databaseUrl.startsWith('pglite://')) {
    const location =
      databaseUrl === 'pglite://memory' ? undefined : databaseUrl.replace(/^pglite:\/\//, '');
    if (location) {
      mkdirSync(dirname(location), { recursive: true });
    }
    const client = new PGlite(location);
    await client.waitReady;

    await runMigrationsRaw(
      async (sql) => {
        await client.exec(sql);
      },
      async () => {
        const res = await client.query<{ id: string }>('SELECT id FROM schema_migrations');
        return new Set(res.rows.map((r) => r.id));
      },
      async (id) => {
        await client.query(
          'INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT DO NOTHING',
          [id],
        );
      },
    );

    const db = drizzlePglite(client, { schema });
    return {
      db,
      close: async () => {
        await client.close();
      },
    };
  }

  const pool = new pg.Pool({ connectionString: databaseUrl });
  await runMigrationsRaw(
    async (sql) => {
      await pool.query(sql);
    },
    async () => {
      const res = await pool.query<{ id: string }>('SELECT id FROM schema_migrations');
      return new Set(res.rows.map((r) => r.id));
    },
    async (id) => {
      await pool.query('INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT DO NOTHING', [
        id,
      ]);
    },
  );

  const db = drizzlePg(pool, { schema });
  return {
    db,
    close: async () => {
      await pool.end();
    },
  };
}
