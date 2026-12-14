import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

// A migration is frozen once applied: value lists are written out here, not imported from vocabulary.ts.

export const initial: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      CREATE TABLE projects (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        name text NOT NULL UNIQUE CHECK (btrim(name) <> ''),
        repository_path text NOT NULL CHECK (btrim(repository_path) <> ''),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      -- Departments are the folders in the studio's .claude/agents/, roles the role files inside them.
      -- A task references (department, role) here, so a role outside its department is rejected.
      CREATE TABLE roles (
        department text NOT NULL CHECK (
          department IN ('management', 'product-engineering', 'sales-marketing', 'documents-legal', 'finance')
        ),
        name text NOT NULL UNIQUE,
        PRIMARY KEY (department, name)
      );
      INSERT INTO roles (department, name) VALUES
        ('management', 'cto'),
        ('product-engineering', 'designer'),
        ('product-engineering', 'developer'),
        ('product-engineering', 'ops'),
        ('product-engineering', 'product-manager'),
        ('product-engineering', 'qa-engineer'),
        ('sales-marketing', 'marketing'),
        ('sales-marketing', 'researcher'),
        ('sales-marketing', 'sales'),
        ('documents-legal', 'documents'),
        ('documents-legal', 'legal'),
        ('finance', 'finance');

      CREATE TABLE tasks (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        project_id bigint NOT NULL REFERENCES projects (id) ON DELETE RESTRICT,
        title text NOT NULL CHECK (btrim(title) <> ''),
        description text NOT NULL DEFAULT '',
        acceptance_criteria text NOT NULL DEFAULT '',
        department text NOT NULL CHECK (
          department IN ('management', 'product-engineering', 'sales-marketing', 'documents-legal', 'finance')
        ),
        role text NOT NULL,
        priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
        status text NOT NULL DEFAULT 'todo' CHECK (
          status IN ('todo', 'in_progress', 'review', 'waiting_for_approval', 'waiting_for_quota', 'done', 'cancelled')
        ),
        position integer NOT NULL CHECK (position >= 0),
        source_file text UNIQUE CHECK (btrim(source_file) <> ''),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT tasks_role_in_department FOREIGN KEY (department, role) REFERENCES roles (department, name),
        -- Deferrable, so a reorder can move several tasks inside one transaction.
        CONSTRAINT tasks_project_position_unique UNIQUE (project_id, position) DEFERRABLE INITIALLY IMMEDIATE
      );

      CREATE TABLE handoffs (
        task_id bigint PRIMARY KEY REFERENCES tasks (id) ON DELETE CASCADE,
        done text NOT NULL DEFAULT '',
        in_progress text NOT NULL DEFAULT '',
        next_steps text NOT NULL DEFAULT '',
        how_to_verify text NOT NULL DEFAULT '',
        open_questions text NOT NULL DEFAULT '',
        updated_at timestamptz NOT NULL DEFAULT now(),
        updated_by text NOT NULL CHECK (btrim(updated_by) <> '')
      );

      CREATE TABLE runs (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        task_id bigint NOT NULL REFERENCES tasks (id) ON DELETE RESTRICT,
        start_provider text NOT NULL CHECK (start_provider IN ('claude', 'codex')),
        provider text NOT NULL CHECK (provider IN ('claude', 'codex')),
        permission_profile text NOT NULL CHECK (btrim(permission_profile) <> ''),
        status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed', 'cancelled')),
        started_at timestamptz NOT NULL DEFAULT now(),
        finished_at timestamptz,
        final_message text,
        commits text[] NOT NULL DEFAULT '{}',
        CONSTRAINT runs_finished_when_not_running CHECK ((status = 'running') = (finished_at IS NULL)),
        CONSTRAINT runs_finished_after_start CHECK (finished_at IS NULL OR finished_at >= started_at)
      );
      CREATE UNIQUE INDEX runs_one_running_per_task ON runs (task_id) WHERE status = 'running';

      -- The primary key (run_id, sequence) makes re-reading a JSONL file unable to duplicate events.
      CREATE TABLE run_events (
        run_id bigint NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
        sequence integer NOT NULL CHECK (sequence >= 0),
        schema_version text NOT NULL CHECK (btrim(schema_version) <> ''),
        type text NOT NULL CHECK (btrim(type) <> ''),
        payload jsonb NOT NULL,
        event_time timestamptz NOT NULL,
        PRIMARY KEY (run_id, sequence)
      );

      CREATE TABLE approvals (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        task_id bigint NOT NULL REFERENCES tasks (id) ON DELETE RESTRICT,
        request text NOT NULL CHECK (btrim(request) <> ''),
        evidence text NOT NULL DEFAULT '',
        decision text CHECK (decision IN ('approved', 'rejected')),
        comment text,
        decided_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        -- Undecided: no decision data. Decided: decision, a non-empty comment and the time, all together.
        CONSTRAINT approvals_decision_complete CHECK (
          (decision IS NULL AND comment IS NULL AND decided_at IS NULL)
          OR (decision IS NOT NULL AND btrim(comment) <> '' AND decided_at IS NOT NULL)
        )
      );

      CREATE INDEX tasks_status_idx ON tasks (status);
      CREATE INDEX runs_task_id_idx ON runs (task_id);
      CREATE INDEX approvals_task_id_idx ON approvals (task_id);
      CREATE INDEX approvals_pending_idx ON approvals (created_at) WHERE decision IS NULL;
    `.execute(db);
  },

  async down(db: Kysely<unknown>): Promise<void> {
    await sql`
      DROP TABLE approvals;
      DROP TABLE run_events;
      DROP TABLE runs;
      DROP TABLE handoffs;
      DROP TABLE tasks;
      DROP TABLE roles;
      DROP TABLE projects;
    `.execute(db);
  },
};
