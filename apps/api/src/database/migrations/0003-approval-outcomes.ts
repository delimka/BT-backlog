import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * Task 009: an approval request names the task status that follows an approval, a decision records who made it
 * and the status the task got, and a task has at most one pending request at a time (deciding it then decides
 * where the task goes without ambiguity).
 */
export const approvalOutcomes: Migration = {
  async up(db: Kysely<unknown>): Promise<void> {
    await sql`
      ALTER TABLE approvals
        ADD COLUMN status_on_approve text NOT NULL DEFAULT 'todo' CHECK (
          status_on_approve IN ('todo', 'in_progress', 'review', 'waiting_for_approval', 'waiting_for_quota', 'done', 'cancelled')
        ),
        ADD COLUMN status_after_decision text CHECK (
          status_after_decision IN ('todo', 'in_progress', 'review', 'waiting_for_approval', 'waiting_for_quota', 'done', 'cancelled')
        ),
        ADD COLUMN decided_by text CHECK (btrim(decided_by) <> '');

      UPDATE approvals SET decided_by = 'owner' WHERE decision IS NOT NULL;

      ALTER TABLE approvals ADD CONSTRAINT approvals_decided_by_with_decision
        CHECK ((decision IS NULL) = (decided_by IS NULL));

      CREATE UNIQUE INDEX approvals_one_pending_per_task ON approvals (task_id) WHERE decision IS NULL;
    `.execute(db);
  },

  async down(db: Kysely<unknown>): Promise<void> {
    await sql`
      DROP INDEX approvals_one_pending_per_task;
      ALTER TABLE approvals DROP CONSTRAINT approvals_decided_by_with_decision;
      ALTER TABLE approvals
        DROP COLUMN decided_by,
        DROP COLUMN status_after_decision,
        DROP COLUMN status_on_approve;
    `.execute(db);
  },
};
