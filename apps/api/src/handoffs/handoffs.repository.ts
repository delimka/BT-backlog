import { sql, type Kysely } from 'kysely';
import type { Database, Handoff } from '../database/schema';

export interface HandoffInput {
  done: string;
  inProgress: string;
  nextSteps: string;
  howToVerify: string;
  openQuestions: string;
  updatedBy: string;
}

/** A task has one handoff, its current state; saving replaces it. */
export async function saveHandoff(db: Kysely<Database>, taskId: string, input: HandoffInput): Promise<Handoff> {
  const updatedAt = sql<Date>`now()`;
  return db
    .insertInto('handoffs')
    .values({ taskId, ...input, updatedAt })
    .onConflict((oc) => oc.column('taskId').doUpdateSet({ ...input, updatedAt }))
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function getHandoff(db: Kysely<Database>, taskId: string): Promise<Handoff | undefined> {
  return db.selectFrom('handoffs').selectAll().where('taskId', '=', taskId).executeTakeFirst();
}
