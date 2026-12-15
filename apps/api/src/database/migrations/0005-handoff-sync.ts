import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * Task 008: the worker reads the handoff back from a run's task file. A saved handoff that differs from the
 * current one moves the current one into `handoff_history`. A run records the digest of the task file it last
 * read (so an unchanged file is not read again) and the warnings the file gave (malformed handoff, invalid
 * status).
 */
export const handoffSync: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      CREATE TABLE handoff_history (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        task_id bigint NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
        done text NOT NULL,
        in_progress text NOT NULL,
        next_steps text NOT NULL,
        how_to_verify text NOT NULL,
        open_questions text NOT NULL,
        updated_at timestamptz NOT NULL,
        updated_by text NOT NULL CHECK (btrim(updated_by) <> ''),
        replaced_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX handoff_history_task ON handoff_history (task_id, id DESC);

      ALTER TABLE runs
        ADD COLUMN task_file_digest text CHECK (task_file_digest ~ '^[0-9a-f]{64}$'),
        ADD COLUMN warnings text[] NOT NULL DEFAULT '{}';
    `.execute(db);
  },

  async down(db: Kysely<unknown>): Promise<void> {
    await sql`
      ALTER TABLE runs DROP COLUMN task_file_digest, DROP COLUMN warnings;
      DROP TABLE handoff_history;
    `.execute(db);
  },
};
