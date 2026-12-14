import { sql, type Kysely } from 'kysely';
import type { Database, Run, RunEvent } from '../database/schema';
import type { Provider, RunStatus } from '../database/vocabulary';

export interface NewRun {
  taskId: string;
  startProvider: Provider;
  permissionProfile: string;
}

/** Starts a run with its start provider as the current one. The database allows one running run per task. */
export async function createRun(db: Kysely<Database>, input: NewRun): Promise<Run> {
  return db
    .insertInto('runs')
    .values({ ...input, provider: input.startProvider })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function getRun(db: Kysely<Database>, id: string): Promise<Run | undefined> {
  return db.selectFrom('runs').selectAll().where('id', '=', id).executeTakeFirst();
}

export interface RunResult {
  status: Exclude<RunStatus, 'running'>;
  finalMessage: string | null;
  commits: string[];
}

/** Finishes a running run. Returns undefined when the run does not exist or has already finished. */
export async function finishRun(db: Kysely<Database>, id: string, result: RunResult): Promise<Run | undefined> {
  return db
    .updateTable('runs')
    // The database clock, like started_at: the host clock can be behind the database's.
    .set({ ...result, finishedAt: sql<Date>`now()` })
    .where('id', '=', id)
    .where('status', '=', 'running')
    .returningAll()
    .executeTakeFirst();
}

export interface RunEventInput {
  runId: string;
  sequence: number;
  schemaVersion: string;
  type: string;
  /** Stored as given; the runtime's JSONL schema defines it. */
  payload: unknown;
  eventTime: Date;
}

/**
 * Stores one event. Returns false when an event with this run and sequence number is already stored, so a
 * JSONL file can be read again from the start without duplicating events.
 */
export async function appendRunEvent(db: Kysely<Database>, event: RunEventInput): Promise<boolean> {
  const inserted = await db
    .insertInto('runEvents')
    .values({ ...event, payload: JSON.stringify(event.payload) })
    .onConflict((oc) => oc.columns(['runId', 'sequence']).doNothing())
    .returning('sequence')
    .executeTakeFirst();
  return inserted !== undefined;
}

export async function listRunEvents(db: Kysely<Database>, runId: string): Promise<RunEvent[]> {
  return db.selectFrom('runEvents').selectAll().where('runId', '=', runId).orderBy('sequence').execute();
}
