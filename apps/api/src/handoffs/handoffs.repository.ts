import { sql, type Kysely } from 'kysely';
import type { Database, Handoff, HandoffVersion } from '../database/schema';
import { normaliseHandoffText } from './handoff-text';

export interface HandoffInput {
  done: string;
  inProgress: string;
  nextSteps: string;
  howToVerify: string;
  openQuestions: string;
  updatedBy: string;
}

export type HandoffFields = Omit<HandoffInput, 'updatedBy'>;

/** The five text fields of a handoff, in template order. */
export const HANDOFF_FIELDS: readonly (keyof HandoffFields)[] = ['done', 'inProgress', 'nextSteps', 'howToVerify', 'openQuestions'];

/** Equal under the task file's text rule (`normaliseHandoffText`): spaces and tabs at line ends do not count. */
export function sameHandoff(a: HandoffFields, b: HandoffFields): boolean {
  return HANDOFF_FIELDS.every((field) => normaliseHandoffText(a[field]) === normaliseHandoffText(b[field]));
}

/**
 * A task has one current handoff; saving replaces it. When the text changes, the replaced version is copied to
 * `handoff_history` by the same statement, so the history and the current handoff cannot disagree.
 */
export async function saveHandoff(db: Kysely<Database>, taskId: string, input: HandoffInput): Promise<Handoff> {
  const updatedAt = sql<Date>`now()`;
  return db
    .with('moved', (qb) =>
      qb
        .insertInto('handoffHistory')
        .columns(['taskId', 'done', 'inProgress', 'nextSteps', 'howToVerify', 'openQuestions', 'updatedAt', 'updatedBy'])
        .expression(
          qb
            .selectFrom('handoffs')
            .select(['taskId', 'done', 'inProgress', 'nextSteps', 'howToVerify', 'openQuestions', 'updatedAt', 'updatedBy'])
            .where('taskId', '=', taskId)
            .where(
              sql<boolean>`(done, in_progress, next_steps, how_to_verify, open_questions) IS DISTINCT FROM
                (${input.done}::text, ${input.inProgress}::text, ${input.nextSteps}::text, ${input.howToVerify}::text, ${input.openQuestions}::text)`,
            ),
        )
        .returning('id'),
    )
    .insertInto('handoffs')
    .values({ taskId, ...input, updatedAt })
    .onConflict((oc) => oc.column('taskId').doUpdateSet({ ...input, updatedAt }))
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function getHandoff(db: Kysely<Database>, taskId: string): Promise<Handoff | undefined> {
  return db.selectFrom('handoffs').selectAll().where('taskId', '=', taskId).executeTakeFirst();
}

/** Replaced versions of a task's handoff, newest first. */
export async function listHandoffHistory(db: Kysely<Database>, taskId: string, limit = 10): Promise<HandoffVersion[]> {
  return db.selectFrom('handoffHistory').selectAll().where('taskId', '=', taskId).orderBy('id', 'desc').limit(limit).execute();
}
