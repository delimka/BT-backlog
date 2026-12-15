import { sql, type Kysely } from 'kysely';
import { isUniqueViolation } from '../common/database-errors';
import type { Approval, Database, Task } from '../database/schema';
import type { ApprovalDecision, TaskStatus } from '../database/vocabulary';

export interface NewApproval {
  taskId: string;
  request: string;
  evidence?: string;
  statusOnApprove?: TaskStatus;
}

/** Decisions are attributed to the owner: the app has one user and no login (task 009 notes). */
export const DECIDED_BY_OWNER = 'owner';

export async function createApproval(db: Kysely<Database>, input: NewApproval): Promise<Approval> {
  return db.insertInto('approvals').values(input).returningAll().executeTakeFirstOrThrow();
}

/**
 * Records a decision once. Returns undefined when the approval does not exist or is already decided.
 * `statusAfterDecision` is the status the caller gives the task; it is stored for the record only.
 */
export async function decideApproval(
  db: Kysely<Database>,
  id: string,
  decision: ApprovalDecision,
  comment: string,
  statusAfterDecision: TaskStatus | null = null,
  decidedBy: string = DECIDED_BY_OWNER,
): Promise<Approval | undefined> {
  return db
    .updateTable('approvals')
    .set({ decision, comment, decidedAt: sql<Date>`now()`, decidedBy, statusAfterDecision })
    .where('id', '=', id)
    .where('decision', 'is', null)
    .returningAll()
    .executeTakeFirst();
}

export async function listPendingApprovals(db: Kysely<Database>): Promise<Approval[]> {
  return db.selectFrom('approvals').selectAll().where('decision', 'is', null).orderBy('createdAt').execute();
}

export async function getApproval(db: Kysely<Database>, id: string): Promise<Approval | undefined> {
  return db.selectFrom('approvals').selectAll().where('id', '=', id).executeTakeFirst();
}

export interface ApprovalFilter {
  taskId?: string;
  pending?: boolean;
}

/** An approval with the title, status and project of its task, as the approvals list shows it. */
export interface ApprovalWithTask extends Approval {
  taskTitle: string;
  taskStatus: TaskStatus;
  projectId: string;
  projectName: string;
}

/** Pending requests oldest first (the queue to work through); decided ones newest first. */
export async function listApprovals(db: Kysely<Database>, filter: ApprovalFilter = {}): Promise<ApprovalWithTask[]> {
  let query = db
    .selectFrom('approvals')
    .innerJoin('tasks', 'tasks.id', 'approvals.taskId')
    .innerJoin('projects', 'projects.id', 'tasks.projectId')
    .selectAll('approvals')
    .select([
      'tasks.title as taskTitle',
      'tasks.status as taskStatus',
      'projects.id as projectId',
      'projects.name as projectName',
    ]);
  if (filter.taskId !== undefined) query = query.where('approvals.taskId', '=', filter.taskId);
  if (filter.pending === true) query = query.where('approvals.decision', 'is', null);
  if (filter.pending === false) query = query.where('approvals.decision', 'is not', null);
  return query
    .orderBy(sql`approvals.decision IS NULL`, 'desc')
    .orderBy(sql`CASE WHEN approvals.decision IS NULL THEN approvals.created_at END`, 'asc')
    .orderBy('approvals.createdAt', 'desc')
    .orderBy('approvals.id', 'desc')
    .execute();
}

export type RequestApprovalResult =
  | { outcome: 'created'; approval: Approval; task: Task }
  | { outcome: 'task_not_found' }
  | { outcome: 'already_pending'; approvalId: string };

/** Creates a request and puts its task in `waiting_for_approval`, in one transaction. */
export async function requestApproval(db: Kysely<Database>, input: NewApproval): Promise<RequestApprovalResult> {
  try {
    return await db.transaction().execute(async (trx): Promise<RequestApprovalResult> => {
      const task = await trx.selectFrom('tasks').select('id').where('id', '=', input.taskId).forUpdate().executeTakeFirst();
      if (task === undefined) return { outcome: 'task_not_found' };
      const pending = await trx
        .selectFrom('approvals')
        .select('id')
        .where('taskId', '=', input.taskId)
        .where('decision', 'is', null)
        .executeTakeFirst();
      if (pending !== undefined) return { outcome: 'already_pending', approvalId: pending.id };
      const approval = await trx.insertInto('approvals').values(input).returningAll().executeTakeFirstOrThrow();
      const updated = await trx
        .updateTable('tasks')
        .set({ status: 'waiting_for_approval' })
        .where('id', '=', input.taskId)
        .returningAll()
        .executeTakeFirstOrThrow();
      return { outcome: 'created', approval, task: updated };
    });
  } catch (error) {
    // Two simultaneous requests: the task lock serialises them, the partial unique index is the backstop.
    if (isUniqueViolation(error, 'approvals_one_pending_per_task')) {
      const pending = await db
        .selectFrom('approvals')
        .select('id')
        .where('taskId', '=', input.taskId)
        .where('decision', 'is', null)
        .executeTakeFirst();
      if (pending !== undefined) return { outcome: 'already_pending', approvalId: pending.id };
    }
    throw error;
  }
}

export interface DecisionInput {
  decision: ApprovalDecision;
  comment: string;
  /** For a rejection: the status the owner picked; defaults to `todo`. Approvals use the request's status. */
  status?: TaskStatus;
}

export type DecideResult =
  | { outcome: 'decided'; approval: Approval; task: Task }
  | { outcome: 'not_found' }
  | { outcome: 'already_decided'; approval: Approval };

/** Stores the decision and moves the task to the resulting status, in one transaction. */
export async function decideAndApply(db: Kysely<Database>, id: string, input: DecisionInput): Promise<DecideResult> {
  return db.transaction().execute(async (trx): Promise<DecideResult> => {
    const current = await trx.selectFrom('approvals').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
    if (current === undefined) return { outcome: 'not_found' };
    if (current.decision !== null) return { outcome: 'already_decided', approval: current };
    const status: TaskStatus =
      input.decision === 'approved' ? current.statusOnApprove : (input.status ?? 'todo');
    const approval = await decideApproval(trx, id, input.decision, input.comment, status);
    if (approval === undefined) return { outcome: 'already_decided', approval: current };
    const task = await trx
      .updateTable('tasks')
      .set({ status })
      .where('id', '=', current.taskId)
      .returningAll()
      .executeTakeFirstOrThrow();
    return { outcome: 'decided', approval, task };
  });
}
