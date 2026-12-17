// Dumps the local database to a plain SQL file.
// Usage: pnpm db:backup [file] [--database <name>]
// Default file: <BT_BACKUP_FOLDER, default backups>/<database>-<UTC timestamp>.sql (not tracked by Git).
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT, backupDatabase, loadRootEnv, readDbEnv, scriptSettings } from './lib/db.ts';

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { database: { type: 'string' } },
    allowPositionals: true,
  });
  loadRootEnv();
  const settings = scriptSettings();
  const env = readDbEnv(process.env);
  const target = { user: env.user, database: values.database ?? env.database };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = resolve(positionals[0] ?? join(REPO_ROOT, settings.backupFolder, `${target.database}-${stamp}.sql`));

  console.log(`Backup started: database "${target.database}" -> ${file}`);
  await backupDatabase(target, file);
  console.log('Backup finished.');
}

main().catch((error: unknown) => {
  console.error(`Backup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
