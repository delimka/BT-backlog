import { sql, type Kysely } from 'kysely';
import type { Approval, Database } from '../database/schema';
import type { ApprovalDecision } from '../database/vocabulary';

export interface NewApproval {
  taskId: string;
  request: string;
  evidence?: string;
}

export async function createApproval(db: Kysely<Database>, input: NewApproval): Promise<Approval> {
  return db.insertInto('approvals').values(input).returningAll().executeTakeFirstOrThrow();
}

/** Records a decision once. Returns undefined when the approval does not exist or is already decided. */
export async function decideApproval(
  db: Kysely<Database>,
  id: string,
  decision: ApprovalDecision,
  comment: string,
): Promise<Approval | undefined> {
  return db
    .updateTable('approvals')
    .set({ decision, comment, decidedAt: sql<Date>`now()` })
    .where('id', '=', id)
    .where('decision', 'is', null)
    .returningAll()
    .executeTakeFirst();
}

export async function listPendingApprovals(db: Kysely<Database>): Promise<Approval[]> {
  return db.selectFrom('approvals').selectAll().where('decision', 'is', null).orderBy('createdAt').execute();
}
