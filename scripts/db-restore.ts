// Restores a dump made by db-backup into a new or empty database.
// Usage: pnpm db:restore <file> [--database <name>]
// Default database: POSTGRES_DB. A database that already holds tables is refused.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadRootEnv, readDbEnv, restoreDatabase } from './lib/db.ts';

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { database: { type: 'string' } },
    allowPositionals: true,
  });
  const fileArg = positionals[0];
  if (fileArg === undefined) {
    throw new Error('Pass the dump file: pnpm db:restore <file> [--database <name>]');
  }
  loadRootEnv();
  const env = readDbEnv(process.env);
  const target = { user: env.user, database: values.database ?? env.database };
  const file = resolve(fileArg);

  console.log(`Restore started: ${file} -> database "${target.database}"`);
  const { created } = await restoreDatabase(target, file);
  console.log(`Restore finished${created ? ' (database created)' : ''}.`);
}

main().catch((error: unknown) => {
  console.error(`Restore failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
