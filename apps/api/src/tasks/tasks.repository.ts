import type { Kysely } from 'kysely';
import type { Database, NewTask, Task } from '../database/schema';

/** A new task goes to the end of its project's list; the position is assigned here. */
export type NewTaskInput = Omit<NewTask, 'position'>;

export async function createTask(db: Kysely<Database>, input: NewTaskInput): Promise<Task> {
  return db.transaction().execute(async (trx) => {
    // Locking the project row serialises concurrent creates in one project, so two tasks never get one position.
    await trx.selectFrom('projects').select('id').where('id', '=', input.projectId).forUpdate().executeTakeFirst();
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
  });
}

export async function getTask(db: Kysely<Database>, id: string): Promise<Task | undefined> {
  return db.selectFrom('tasks').selectAll().where('id', '=', id).executeTakeFirst();
}

/** Tasks of one project in their stored order. */
export async function listTasks(db: Kysely<Database>, projectId: string): Promise<Task[]> {
  return db.selectFrom('tasks').selectAll().where('projectId', '=', projectId).orderBy('position').execute();
}

export async function findTaskBySourceFile(db: Kysely<Database>, sourceFile: string): Promise<Task | undefined> {
  return db.selectFrom('tasks').selectAll().where('sourceFile', '=', sourceFile).executeTakeFirst();
}
