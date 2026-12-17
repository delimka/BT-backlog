import { SETTINGS } from '../config';

export const USAGE = `Usage: pnpm import:tasks <root> [--database <name>]

  <root>    folder to search for tasks/*.md files, for example the BT Labs repository
            (each products/<product>/ folder becomes a project; the nearest folder above it with the
            shared handoff or the runs folder becomes the project's run workspace)

Files already imported are skipped; the source files are never changed. The database defaults to ${SETTINGS.databaseName.env}.`;

const DATABASE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

export interface ImportArgs {
  root: string;
  database: string | undefined;
}

export function parseImportArgs(argv: readonly string[]): ImportArgs {
  let root: string | undefined;
  let database: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--') continue;
    if (arg === '--database') {
      database = argv[index + 1];
      index += 1;
      if (database === undefined || !DATABASE_NAME.test(database)) {
        throw new Error('--database needs a name of lowercase letters, digits and underscores');
      }
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (root === undefined) {
      root = arg;
    } else {
      throw new Error(`Only one root folder can be given; got also ${arg}`);
    }
  }
  if (root === undefined) throw new Error('Give the folder to import from');
  return { root, database };
}
