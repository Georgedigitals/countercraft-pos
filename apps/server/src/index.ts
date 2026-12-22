import 'dotenv/config';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { parseEnv } from './env.js';

const env = parseEnv();
const dbHandle = await createDatabase(env.DATABASE_URL);
const app = buildServer(env, dbHandle.db);

const shutdown = async () => {
  await app.close();
  await dbHandle.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

try {
  await app.listen({ port: env.PORT, host: env.HOST });
} catch (error) {
  app.log.error(error);
  await dbHandle.close();
  process.exit(1);
}
