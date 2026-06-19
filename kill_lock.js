const { Client } = require('pg');
const client = new Client({ connectionString: "postgresql://neondb_owner:npg_VtyQrgYfk7q9@ep-bitter-flower-an98senv-pooler.c-6.us-east-1.aws.neon.tech/neondb?sslmode=require" });
async function run() {
  await client.connect();
  const res = await client.query(`
    SELECT pid
    FROM pg_locks
    WHERE locktype = 'advisory' AND objid = 72707369;
  `);
  for (const row of res.rows) {
    console.log('Killing PID:', row.pid);
    try {
      await client.query(`SELECT pg_terminate_backend(${row.pid});`);
    } catch(e) {}
  }
  console.log('Done');
  await client.end();
}
run().catch(console.error);
