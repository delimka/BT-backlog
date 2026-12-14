import { loadRootEnv, readApiConfig } from '../config';
import { createKysely } from './kysely';
import { COMMANDS, USAGE, parseArgs, type CliArgs } from './migrate-args';

// Entry point of `pnpm db:migrate`; argument parsing lives in migrate-args.ts so tests can import it.
async function main(): Promise<void> {
  let args: CliArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  loadRootEnv(__dirname);
  const config = readApiConfig(process.env);
  const database = args.database ?? config.database.database;
  const db = createKysely({ ...config.database, database });
  try {
    console.log(`Migrating database "${database}": ${args.command}`);
    const steps = await COMMANDS[args.command](db);
    console.log(steps.length === 0 ? 'Nothing to do.' : steps.join('\n'));
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(`Migration failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
