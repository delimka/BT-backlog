import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * Task 012, owner requirement 2026-12-17: every setting lives in one configuration file (`backlog.config.json`),
 * which the settings page writes, so the `settings` table goes; `setting_changes` stays as the record of who changed
 * what and when. Values saved in the table before this migration stay readable in `setting_changes`.
 *
 * Owner decision 2026-12-17: the app's usage threshold is empty by default and the agent profile's `quota_threshold`
 * applies. A run records the threshold it used and who set it; a profile's share can be a fraction of a percent.
 */
export const settingsFile: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      DROP TABLE settings;
      ALTER TABLE runs DROP CONSTRAINT runs_quota_threshold_check;
      ALTER TABLE runs ALTER COLUMN quota_threshold TYPE real;
      ALTER TABLE runs
        ADD CONSTRAINT runs_quota_threshold_check CHECK (quota_threshold > 0 AND quota_threshold <= 100),
        ADD COLUMN quota_threshold_source text CHECK (quota_threshold_source IN ('app', 'profile', 'runtime')),
        ADD CONSTRAINT runs_quota_threshold_known CHECK (
          quota_threshold_source IS NULL
          OR (quota_threshold_source = 'runtime') = (quota_threshold IS NULL)
        );
      UPDATE runs SET quota_threshold_source = 'app' WHERE quota_threshold IS NOT NULL;
    `.execute(db);
  },

  async down(db: Kysely<unknown>): Promise<void> {
    await sql`
      ALTER TABLE runs DROP CONSTRAINT runs_quota_threshold_known, DROP COLUMN quota_threshold_source;
      ALTER TABLE runs DROP CONSTRAINT runs_quota_threshold_check;
      ALTER TABLE runs ALTER COLUMN quota_threshold TYPE integer USING GREATEST(1, round(quota_threshold));
      ALTER TABLE runs ADD CONSTRAINT runs_quota_threshold_check CHECK (quota_threshold BETWEEN 1 AND 100);
      CREATE TABLE settings (
        key text PRIMARY KEY CHECK (btrim(key) <> ''),
        value jsonb NOT NULL,
        changed_at timestamptz NOT NULL DEFAULT now(),
        changed_by text NOT NULL CHECK (btrim(changed_by) <> '')
      );
    `.execute(db);
  },
};
