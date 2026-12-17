import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * Task 012: run-time settings changed in the app, one row per setting, with every change kept in
 * `setting_changes` (who, when, old and new value). The single JSON row of `run_settings` (task 011) moves into
 * it. Projects get a run workspace separate from their repository path, and app runs record the usage threshold
 * they were started with. An external run that ended without a final event is marked, so it can be reopened.
 */
export const settings: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      CREATE TABLE settings (
        key text PRIMARY KEY CHECK (btrim(key) <> ''),
        value jsonb NOT NULL,
        changed_at timestamptz NOT NULL DEFAULT now(),
        changed_by text NOT NULL CHECK (btrim(changed_by) <> '')
      );
      CREATE TABLE setting_changes (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        key text NOT NULL CHECK (btrim(key) <> ''),
        old_value jsonb,
        new_value jsonb,
        changed_at timestamptz NOT NULL DEFAULT now(),
        changed_by text NOT NULL CHECK (btrim(changed_by) <> '')
      );
      CREATE INDEX setting_changes_key ON setting_changes (key, changed_at DESC, id DESC);
      INSERT INTO settings (key, value, changed_by)
        SELECT entry.key, entry.value, 'migration' FROM run_settings, jsonb_each(run_settings.value) AS entry;
      INSERT INTO setting_changes (key, old_value, new_value, changed_by)
        SELECT key, NULL, value, 'migration' FROM settings;
      DROP TABLE run_settings;

      ALTER TABLE projects ADD COLUMN workspace_path text CHECK (btrim(workspace_path) <> '');
      ALTER TABLE runs
        ADD COLUMN quota_threshold integer CHECK (quota_threshold BETWEEN 1 AND 100),
        ADD COLUMN ended_without_final_event boolean NOT NULL DEFAULT false;
    `.execute(db);
  },

  async down(db: Kysely<unknown>): Promise<void> {
    await sql`
      ALTER TABLE runs DROP COLUMN quota_threshold, DROP COLUMN ended_without_final_event;
      ALTER TABLE projects DROP COLUMN workspace_path;
      CREATE TABLE run_settings (singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton), value jsonb NOT NULL);
      INSERT INTO run_settings (singleton, value) SELECT true, jsonb_object_agg(key, value) FROM settings HAVING count(*) > 0;
      DROP TABLE setting_changes;
      DROP TABLE settings;
    `.execute(db);
  },
};
