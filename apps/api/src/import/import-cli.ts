import { existsSync, statSync } from 'node:fs';
import { loadApiConfig, runSettingsOf } from '../config';
import { createKysely } from '../database/kysely';
import { USAGE, parseImportArgs, type ImportArgs } from './import-args';
import { formatReport, importTasks } from './import-tasks';

// Entry point of `pnpm import:tasks`; argument parsing lives in import-args.ts so tests can import it.
async function main(): Promise<void> {
  let args: ImportArgs;
  try {
    args = parseImportArgs(process.argv.slice(2));
    if (!existsSync(args.root) || !statSync(args.root).isDirectory()) throw new Error(`Not a folder: ${args.root}`);
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  const config = loadApiConfig(__dirname);
  const db = createKysely({ ...config.database, database: args.database ?? config.database.database });
  try {
    const report = await importTasks(db, args.root, runSettingsOf(config.settings.values));
    console.log(formatReport(report));
    if (report.failed.length > 0) process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(`Import failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
