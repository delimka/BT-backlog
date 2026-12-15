import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * Task 006: a run records where the runtime writes (its folder, events file and log), the process, how far the
 * events file has been read (so a restarted worker resumes without gaps or duplicates) and why it ended. An
 * event the worker cannot read is stored raw and marked unreadable.
 */
export const runProcess: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      ALTER TABLE runs
        ADD COLUMN run_directory text CHECK (btrim(run_directory) <> ''),
        ADD COLUMN events_file text CHECK (btrim(events_file) <> ''),
        ADD COLUMN log_file text CHECK (btrim(log_file) <> ''),
        ADD COLUMN task_file text CHECK (btrim(task_file) <> ''),
        ADD COLUMN pid integer CHECK (pid > 0),
        ADD COLUMN events_offset bigint NOT NULL DEFAULT 0 CHECK (events_offset >= 0),
        ADD COLUMN events_read integer NOT NULL DEFAULT 0 CHECK (events_read >= 0),
        ADD COLUMN exit_code integer,
        ADD COLUMN failure_reason text;

      ALTER TABLE run_events ADD COLUMN readable boolean NOT NULL DEFAULT true;
    `.execute(db);
  },

  async down(db: Kysely<unknown>): Promise<void> {
    await sql`
      ALTER TABLE run_events DROP COLUMN readable;
      ALTER TABLE runs
        DROP COLUMN run_directory, DROP COLUMN events_file, DROP COLUMN log_file, DROP COLUMN task_file, DROP COLUMN pid,
        DROP COLUMN events_offset, DROP COLUMN events_read, DROP COLUMN exit_code, DROP COLUMN failure_reason;
    `.execute(db);
  },
};
