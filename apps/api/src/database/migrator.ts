import type { Kysely } from 'kysely';
import { Migrator, NO_MIGRATIONS, type Migration, type MigrationResultSet } from 'kysely/migration';
import { initial } from './migrations/0001-initial';
import { backlogTimes } from './migrations/0002-backlog-times';
import { approvalOutcomes } from './migrations/0003-approval-outcomes';
import { runProcess } from './migrations/0004-run-process';
import { handoffSync } from './migrations/0005-handoff-sync';
import { externalRuns } from './migrations/0006-external-runs';
import { settings } from './migrations/0007-settings';
import { settingsFile } from './migrations/0008-settings-file';
import { runSummary } from './migrations/0009-run-summary';

/** Every migration, in order. Names sort alphabetically; never rename or edit one that has been applied. */
export const MIGRATIONS: Readonly<Record<string, Migration>> = {
  '0001_initial': initial,
  '0002_backlog_times': backlogTimes,
  '0003_approval_outcomes': approvalOutcomes,
  '0004_run_process': runProcess,
  '0005_handoff_sync': handoffSync,
  '0006_external_runs': externalRuns,
  '0007_settings': settings,
  '0008_settings_file': settingsFile,
  '0009_run_summary': runSummary,
};

// Migrations work on any schema state, so they take Kysely<any>, as the Kysely migration docs do;
// Kysely<unknown> rejects the typed Kysely<Database> the app passes in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyKysely = Kysely<any>;

export class MigrationError extends Error {
  override name = 'MigrationError';
}

export function createMigrator(db: AnyKysely): Migrator {
  return new Migrator({ db, provider: { getMigrations: () => Promise.resolve({ ...MIGRATIONS }) } });
}

/** One line per migration that ran, or throws with the failing migration's name and cause. */
function unwrap(result: MigrationResultSet): string[] {
  if (result.error !== undefined) {
    const failed = result.results?.find((item) => item.status === 'Error')?.migrationName;
    const cause = result.error instanceof Error ? result.error.message : JSON.stringify(result.error);
    throw new MigrationError(failed === undefined ? cause : `${failed}: ${cause}`, { cause: result.error });
  }
  return (result.results ?? []).map((item) => `${item.direction === 'Up' ? 'applied' : 'rolled back'} ${item.migrationName}`);
}

export async function migrateToLatest(db: AnyKysely): Promise<string[]> {
  return unwrap(await createMigrator(db).migrateToLatest());
}

/** Rolls back the most recent migration. */
export async function migrateDown(db: AnyKysely): Promise<string[]> {
  return unwrap(await createMigrator(db).migrateDown());
}

/** Rolls back every migration, then applies them all again. Deletes all data. */
export async function rebuild(db: AnyKysely): Promise<string[]> {
  const migrator = createMigrator(db);
  const down = unwrap(await migrator.migrateTo(NO_MIGRATIONS));
  const up = unwrap(await migrator.migrateToLatest());
  return [...down, ...up];
}
