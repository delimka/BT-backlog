import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

export const externalRuns: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      ALTER TABLE runs
        ALTER COLUMN task_id DROP NOT NULL,
        ADD COLUMN project_id bigint REFERENCES projects(id) ON DELETE RESTRICT,
        ADD COLUMN origin text NOT NULL DEFAULT 'app' CHECK (origin IN ('app', 'external')),
        ADD COLUMN external_run_id text,
        ADD COLUMN directory_key text UNIQUE,
        ADD COLUMN provider_order text[] NOT NULL DEFAULT '{}',
        ADD COLUMN permissions jsonb,
        ADD COLUMN last_event_at timestamptz,
        ADD COLUMN last_activity_at timestamptz,
        ADD CONSTRAINT runs_origin_link CHECK (
          (origin = 'app' AND task_id IS NOT NULL) OR
          (origin = 'external' AND project_id IS NOT NULL AND external_run_id IS NOT NULL AND directory_key IS NOT NULL)
        );
      UPDATE runs SET project_id = tasks.project_id FROM tasks WHERE tasks.id = runs.task_id;
      -- External processes can overlap outside our control. App starts lock the task and check all runs.
      DROP INDEX runs_one_running_per_task;
      CREATE UNIQUE INDEX runs_one_running_per_task ON runs(task_id) WHERE status = 'running' AND origin = 'app';
      CREATE INDEX runs_project_id_idx ON runs(project_id);
      CREATE TABLE run_settings (singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton), value jsonb NOT NULL);
    `.execute(db);
  },
  async down(db: Kysely<unknown>): Promise<void> {
    // External runs are copies of their run folders: the next scan after migrating up imports them again.
    await sql`DELETE FROM runs WHERE origin = 'external'`.execute(db);
    await sql`
      DROP TABLE run_settings;
      DROP INDEX runs_project_id_idx;
      DROP INDEX runs_one_running_per_task;
      CREATE UNIQUE INDEX runs_one_running_per_task ON runs(task_id) WHERE status = 'running';
      ALTER TABLE runs DROP CONSTRAINT runs_origin_link, DROP COLUMN project_id, DROP COLUMN origin,
        DROP COLUMN external_run_id, DROP COLUMN directory_key, DROP COLUMN provider_order, DROP COLUMN permissions,
        DROP COLUMN last_event_at, DROP COLUMN last_activity_at, ALTER COLUMN task_id SET NOT NULL;
    `.execute(db);
  },
};
