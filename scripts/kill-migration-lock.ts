/**
 * Terminates sessions holding Prisma Migrate's advisory lock (72707369),
 * for when `prisma migrate` hangs on "Waiting for advisory lock".
 *
 * Reads DATABASE_URL from the environment; never hard-code a connection string.
 *   npx dotenv -e .env.development.local -- ts-node scripts/kill-migration-lock.ts
 */
import { Client } from 'pg';

const PRISMA_MIGRATE_LOCK_ID = 72707369;

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set.');
  }

  const client = new Client({ connectionString });
  await client.connect();
  try {
    const res = await client.query<{ pid: number }>(
      `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND objid = $1`,
      [PRISMA_MIGRATE_LOCK_ID],
    );
    for (const { pid } of res.rows) {
      console.log('Terminating PID:', pid);
      await client
        .query('SELECT pg_terminate_backend($1)', [pid])
        .catch((err: unknown) => console.warn(`  failed for ${pid}:`, err));
    }
    console.log(`Done (${res.rows.length} session(s)).`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
