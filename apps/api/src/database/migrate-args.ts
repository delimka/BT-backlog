import { SETTINGS } from '../config';
import { migrateDown, migrateToLatest, rebuild } from './migrator';

export const USAGE = `Usage: pnpm db:migrate [latest | down | rebuild --confirm] [--database <name>]

  latest    apply every pending migration (default)
  down      roll back the most recent migration
  rebuild   roll back every migration and apply them again; deletes all data, needs --confirm

The database defaults to ${SETTINGS.databaseName.env} from .env.`;

const DATABASE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
export const COMMANDS = { latest: migrateToLatest, down: migrateDown, rebuild } as const;
export type Command = keyof typeof COMMANDS;

export interface CliArgs {
  command: Command;
  database: string | undefined;
  confirmed: boolean;
}

export function parseArgs(argv: readonly string[]): CliArgs {
  let command: Command = 'latest';
  let database: string | undefined;
  let confirmed = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--') {
      continue;
    } else if (arg === '--database') {
      database = argv[index + 1];
      index += 1;
      if (database === undefined || !DATABASE_NAME.test(database)) {
        throw new Error('--database needs a name of lowercase letters, digits and underscores');
      }
    } else if (arg === '--confirm') {
      confirmed = true;
    } else if (arg !== undefined && arg in COMMANDS) {
      command = arg as Command;
    } else {
      throw new Error(`Unknown argument: ${arg ?? ''}`);
    }
  }
  if (command === 'rebuild' && !confirmed) {
    throw new Error('rebuild deletes all data in the database; run it again with --confirm');
  }
  return { command, database, confirmed };
}
