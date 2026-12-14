import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * Task 003: a project can be cancelled, a task records when its status last changed, and `updated_at` is set
 * by the database clock on every update, so no caller can write a host time (QA 002, F2).
 */
export const backlogTimes: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      ALTER TABLE projects ADD COLUMN cancelled_at timestamptz;
      ALTER TABLE tasks ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now();
      UPDATE tasks SET status_changed_at = updated_at;

      CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        NEW.updated_at := now();
        RETURN NEW;
      END;
      $$;

      CREATE FUNCTION set_task_status_changed_at() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
          NEW.status_changed_at := now();
        ELSE
          NEW.status_changed_at := OLD.status_changed_at;
        END IF;
        RETURN NEW;
      END;
      $$;

      CREATE TRIGGER projects_set_updated_at BEFORE UPDATE ON projects
        FOR EACH ROW EXECUTE FUNCTION set_updated_at();
      CREATE TRIGGER tasks_set_updated_at BEFORE UPDATE ON tasks
        FOR EACH ROW EXECUTE FUNCTION set_updated_at();
      CREATE TRIGGER tasks_set_status_changed_at BEFORE INSERT OR UPDATE ON tasks
        FOR EACH ROW EXECUTE FUNCTION set_task_status_changed_at();

      CREATE INDEX tasks_role_idx ON tasks (role);
    `.execute(db);
  },

  async down(db: Kysely<unknown>): Promise<void> {
    await sql`
      DROP INDEX tasks_role_idx;
      DROP TRIGGER tasks_set_status_changed_at ON tasks;
      DROP TRIGGER tasks_set_updated_at ON tasks;
      DROP TRIGGER projects_set_updated_at ON projects;
      DROP FUNCTION set_task_status_changed_at();
      DROP FUNCTION set_updated_at();
      ALTER TABLE tasks DROP COLUMN status_changed_at;
      ALTER TABLE projects DROP COLUMN cancelled_at;
    `.execute(db);
  },
};
