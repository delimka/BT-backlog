import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database, NewTask, Task, TaskUpdate } from '../database/schema';
import type { Role, TaskStatus } from '../database/vocabulary';

/** A new task goes to the end of its project's list; the position is assigned here. */
export type NewTaskInput = Omit<NewTask, 'position'>;

/** Fields a caller may change; the project and the position change only through their own functions. */
export type TaskChanges = Pick<
  TaskUpdate,
  'title' | 'description' | 'acceptanceCriteria' | 'department' | 'role' | 'priority' | 'status'
>;

export interface TaskFilter {
  projectId?: string;
  status?: TaskStatus;
  role?: Role;
}

export type MoveTaskResult =
  | { outcome: 'moved'; tasks: Task[] }
  | { outcome: 'not_found' }
  | { outcome: 'out_of_range'; lastPosition: number };

/** Locks the project row, which serialises every change of positions in that project. */
async function lockProject(trx: Transaction<Database>, projectId: string): Promise<void> {
  await trx.selectFrom('projects').select('id').where('id', '=', projectId).forUpdate().executeTakeFirst();
}

export async function createTask(db: Kysely<Database>, input: NewTaskInput): Promise<Task> {
  return db.transaction().execute((trx) => insertTaskAtEnd(trx, input));
}

/**
 * Inserts a task at the end of its project inside the caller's transaction (the markdown import also stores the
 * handoff in the same transaction).
 */
export async function insertTaskAtEnd(trx: Transaction<Database>, input: NewTaskInput): Promise<Task> {
  // Concurrent creates in one project wait for the lock, so two tasks never get one position.
  await lockProject(trx, input.projectId);
  const { next } = await trx
    .selectFrom('tasks')
    .select((eb) => eb.fn.coalesce(eb(eb.fn.max('position'), '+', 1), eb.lit(0)).as('next'))
    .where('projectId', '=', input.projectId)
    .executeTakeFirstOrThrow();
  return trx
    .insertInto('tasks')
    .values({ ...input, position: Number(next) })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function getTask(db: Kysely<Database>, id: string): Promise<Task | undefined> {
  return db.selectFrom('tasks').selectAll().where('id', '=', id).executeTakeFirst();
}

/** Tasks matching every given filter, in project order and then in their stored order. */
export async function listTasks(db: Kysely<Database>, filter: TaskFilter = {}): Promise<Task[]> {
  let query = db.selectFrom('tasks').selectAll();
  if (filter.projectId !== undefined) query = query.where('projectId', '=', filter.projectId);
  if (filter.status !== undefined) query = query.where('status', '=', filter.status);
  if (filter.role !== undefined) query = query.where('role', '=', filter.role);
  return query.orderBy('projectId').orderBy('position').execute();
}

export async function findTaskBySourceFile(db: Kysely<Database>, sourceFile: string): Promise<Task | undefined> {
  return db.selectFrom('tasks').selectAll().where('sourceFile', '=', sourceFile).executeTakeFirst();
}

/**
 * Returns undefined for an unknown id. With no changes the task is returned as stored. The database sets
 * `updatedAt`, and `statusChangedAt` when the status changes (migration 0002).
 */
export async function updateTask(db: Kysely<Database>, id: string, changes: TaskChanges): Promise<Task | undefined> {
  if (Object.keys(changes).length === 0) {
    return getTask(db, id);
  }
  return db.updateTable('tasks').set(changes).where('id', '=', id).returningAll().executeTakeFirst();
}

export async function cancelTask(db: Kysely<Database>, id: string): Promise<Task | undefined> {
  return updateTask(db, id, { status: 'cancelled' });
}

/**
 * Moves a task to `position` (0-based) within its project and shifts the tasks in between by one, so positions
 * stay unique and contiguous. Returns the project's tasks in their new order.
 */
export async function moveTask(db: Kysely<Database>, id: string, position: number): Promise<MoveTaskResult> {
  return db.transaction().execute(async (trx): Promise<MoveTaskResult> => {
    const found = await trx.selectFrom('tasks').select('projectId').where('id', '=', id).executeTakeFirst();
    if (found === undefined) return { outcome: 'not_found' };
    await lockProject(trx, found.projectId);

    // Read again under the lock: a concurrent move may have changed the position.
    const task = await trx.selectFrom('tasks').select('position').where('id', '=', id).executeTakeFirstOrThrow();
    const { count } = await trx
      .selectFrom('tasks')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('projectId', '=', found.projectId)
      .executeTakeFirstOrThrow();
    const lastPosition = Number(count) - 1;
    if (position > lastPosition) return { outcome: 'out_of_range', lastPosition };

    if (position !== task.position) {
      // The shifts pass through duplicate positions; the unique constraint is checked at commit instead.
      await sql`SET CONSTRAINTS tasks_project_position_unique DEFERRED`.execute(trx);
      const shift = trx.updateTable('tasks').where('projectId', '=', found.projectId).where('id', '!=', id);
      if (position < task.position) {
        await shift
          .set((eb) => ({ position: eb('position', '+', 1) }))
          .where('position', '>=', position)
          .where('position', '<', task.position)
          .execute();
      } else {
        await shift
          .set((eb) => ({ position: eb('position', '-', 1) }))
          .where('position', '>', task.position)
          .where('position', '<=', position)
          .execute();
      }
      await trx.updateTable('tasks').set({ position }).where('id', '=', id).execute();
    }

    const tasks = await trx
      .selectFrom('tasks')
      .selectAll()
      .where('projectId', '=', found.projectId)
      .orderBy('position')
      .execute();
    return { outcome: 'moved', tasks };
  });
}
