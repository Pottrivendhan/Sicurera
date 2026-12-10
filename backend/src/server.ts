import { env } from './config/env.js';
import { initDatabase } from './db/prisma.js';
import { createApp } from './app.js';

async function bootstrap() {
  await initDatabase();
  const app = createApp();
  app.listen(env.port, () => {
    console.log(`[Sicurera API] Listening on http://localhost:${env.port} (${env.usePglite ? 'PGlite Postgres' : 'PostgreSQL'})`);
  });
}

bootstrap().catch((err) => {
  console.error('[VaultX API] Failed to start:', err);
  process.exit(1);
});
