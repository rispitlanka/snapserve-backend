import { PrismaClient } from '@prisma/client';
import { execSync } from 'child_process';

const prisma = new PrismaClient();

async function main() {
  console.log('Starting database cleaning process...');

  try {
    // 1. Fetch all user tables in the public schema
    const tablenames = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename 
      FROM pg_tables 
      WHERE schemaname = 'public' 
        AND tablename != '_prisma_migrations';
    `;

    if (tablenames.length === 0) {
      console.log('No tables found in the database to truncate.');
      return;
    }

    // 2. Wrap table names in double quotes to handle case sensitivity
    const tables = tablenames
      .map(({ tablename }) => `"${tablename}"`)
      .join(', ');

    console.log(`Truncating tables: ${tables}`);

    // 3. Truncate all tables with CASCADE to clean them completely
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} CASCADE;`);
    console.log('All database tables truncated successfully.');

  } catch (error) {
    console.error('Error during database truncation:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Fatal error during clean-db script execution:', err);
  process.exit(1);
});
