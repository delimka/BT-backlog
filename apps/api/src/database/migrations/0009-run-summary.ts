import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * Task 013: a run's summary written by the local model on the owner's request, stored with the run together with
 * the model that wrote it and when. The three are set together; a new summary replaces the old one.
 */
export const runSummary: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      ALTER TABLE runs
        ADD COLUMN summary text CHECK (btrim(summary) <> ''),
        ADD COLUMN summary_model text CHECK (btrim(summary_model) <> ''),
        ADD COLUMN summary_at timestamptz,
        ADD CONSTRAINT runs_summary_complete CHECK (
          (summary IS NULL) = (summary_model IS NULL) AND (summary IS NULL) = (summary_at IS NULL)
        );
    `.execute(db);
  },

  async down(db: Kysely<unknown>): Promise<void> {
    await sql`
      ALTER TABLE runs DROP CONSTRAINT runs_summary_complete, DROP COLUMN summary, DROP COLUMN summary_model, DROP COLUMN summary_at;
    `.execute(db);
  },
};
