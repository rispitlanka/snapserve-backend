/**
 * Recover a database whose schema already matches pending migrations
 * (e.g. applied via `db push`) but `_prisma_migrations` is behind.
 *
 * Loop: migrate deploy → if failure is a prior failed migration (P3009)
 * or "already exists" (P3018), mark that migration applied → retry.
 * Stops on any other error.
 *
 * Usage:
 *   dotenv -e .env.production.local -- ts-node scripts/migrate-baseline.ts
 *   dotenv -e .env.development.local -- ts-node scripts/migrate-baseline.ts
 */
import { spawnSync } from 'child_process';

const MAX_ROUNDS = 80;

const ALREADY_EXISTS_RE =
  /already exists|duplicate key value|relation .* already exists|type .* already exists|column .* already exists|enum label .* already exists/i;

const MIGRATION_NAME_PATTERNS = [
  /Migration name:\s*([^\s]+)/i,
  /The `([^`]+)` migration started at .+ failed/i,
];

function runPrisma(args: string[]): {
  status: number | null;
  output: string;
} {
  const result = spawnSync('npx', ['prisma', ...args], {
    encoding: 'utf8',
    env: process.env,
    shell: false,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  process.stdout.write(output);
  return { status: result.status, output };
}

function extractFailedMigration(output: string): string | null {
  for (const pattern of MIGRATION_NAME_PATTERNS) {
    const match = output.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

function isBaselineResolvable(output: string): boolean {
  const isPriorFailed = output.includes('P3009');
  const isAlreadyExists =
    output.includes('P3018') &&
    (ALREADY_EXISTS_RE.test(output) ||
      output.includes('42701') ||
      output.includes('42710') ||
      output.includes('42P07'));
  return isPriorFailed || isAlreadyExists;
}

function main() {
  console.log(
    'Starting migrate baseline loop (auto-resolve P3009 failed + "already exists")…\n',
  );

  const resolved: string[] = [];

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    console.log(`── deploy round ${round} ──`);
    const deploy = runPrisma(['migrate', 'deploy']);

    if (deploy.status === 0) {
      console.log('\nAll migrations applied successfully.');
      if (resolved.length > 0) {
        console.log(
          `Marked as already applied (${resolved.length}):\n- ${resolved.join('\n- ')}`,
        );
      }
      process.exit(0);
    }

    if (!isBaselineResolvable(deploy.output)) {
      console.error(
        '\nStopped: failure is not a baseline-resolvable conflict. Fix manually.',
      );
      process.exit(deploy.status ?? 1);
    }

    const migration = extractFailedMigration(deploy.output);
    if (!migration) {
      console.error(
        '\nStopped: could not parse failed migration name from Prisma output.',
      );
      process.exit(1);
    }

    if (resolved.includes(migration)) {
      console.error(
        `\nStopped: migration ${migration} failed again after resolve — likely only partially present.`,
      );
      process.exit(1);
    }

    const reason = deploy.output.includes('P3009')
      ? 'clearing failed migration record'
      : 'schema objects already present';
    console.log(`\n${reason}: marking ${migration} as applied…\n`);

    const resolve = runPrisma([
      'migrate',
      'resolve',
      '--applied',
      migration,
    ]);

    if (resolve.status !== 0) {
      console.error(`\nStopped: failed to resolve ${migration}.`);
      process.exit(resolve.status ?? 1);
    }

    resolved.push(migration);
  }

  console.error(`\nStopped: exceeded ${MAX_ROUNDS} rounds.`);
  process.exit(1);
}

main();
