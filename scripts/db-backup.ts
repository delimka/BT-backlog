// Dumps the local database to a plain SQL file.
// Usage: pnpm db:backup [file] [--database <name>]
// Default file: backups/<database>-<UTC timestamp>.sql (the backups/ folder is not tracked by Git).
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT, backupDatabase, loadRootEnv, readDbEnv } from './lib/db.ts';

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { database: { type: 'string' } },
    allowPositionals: true,
  });
  loadRootEnv();
  const env = readDbEnv(process.env);
  const target = { user: env.user, database: values.database ?? env.database };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = resolve(positionals[0] ?? join(REPO_ROOT, 'backups', `${target.database}-${stamp}.sql`));

  console.log(`Backup started: database "${target.database}" -> ${file}`);
  await backupDatabase(target, file);
  console.log('Backup finished.');
}

main().catch((error: unknown) => {
  console.error(`Backup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
