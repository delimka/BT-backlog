import { sql, type Kysely } from 'kysely';
import { isUniqueViolation } from '../common/database-errors';
import type { Database, Run, RunEvent, Task } from '../database/schema';
import type { Provider, QuotaThresholdSource, RunStatus, TaskStatus } from '../database/vocabulary';
import type { ParsedEvent } from './run-events-file';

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
  /** An external run that went quiet without a final event; it is reopened if its events file grows. */
  endedWithoutFinalEvent?: boolean;
  finalMessage: string | null;
  commits: string[];
  exitCode?: number | null;
  failureReason?: string | null;
}

/** Finishes a running run. Returns undefined when the run does not exist or has already finished. */
export async function finishRun(db: Kysely<Database>, id: string, result: RunResult): Promise<Run | undefined> {
  return db
    .updateTable('runs')
    // The database clock, like started_at: the host clock can be behind the database's.
    .set({ ...result, finishedAt: sql<Date>`greatest(now(), started_at)` })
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

/** Task statuses the runtime starts from; any other status is a gate it refuses. */
export const RUNNABLE_STATUSES: readonly TaskStatus[] = ['todo', 'in_progress', 'waiting_for_quota'];

export interface RunStart extends NewRun {
  /** The usage threshold the run is started with, in percent; null when the runtime's own default applies. */
  quotaThreshold: number | null;
  quotaThresholdSource: QuotaThresholdSource;
  runDirectory: string;
  eventsFile: string;
  logFile: string;
  taskFile: string;
}

export type StartRunResult =
  | { outcome: 'started'; run: Run; task: Task }
  | { outcome: 'task_not_found' }
  | { outcome: 'not_runnable'; status: TaskStatus }
  | { outcome: 'already_running'; runId: string };

/** Creates the run and sets the task to `in_progress` in one transaction. One running run per task. */
export async function startRun(db: Kysely<Database>, input: RunStart): Promise<StartRunResult> {
  try {
    return await db.transaction().execute(async (trx): Promise<StartRunResult> => {
      const task = await trx.selectFrom('tasks').select(['status', 'projectId']).where('id', '=', input.taskId).forUpdate().executeTakeFirst();
      if (task === undefined) return { outcome: 'task_not_found' };
      const running = await trx
        .selectFrom('runs')
        .select('id')
        .where('taskId', '=', input.taskId)
        .where('status', '=', 'running')
        .executeTakeFirst();
      if (running !== undefined) return { outcome: 'already_running', runId: running.id };
      if (!RUNNABLE_STATUSES.includes(task.status)) return { outcome: 'not_runnable', status: task.status };
      const run = await trx
        .insertInto('runs')
        .values({ ...input, projectId: task.projectId, provider: input.startProvider })
        .returningAll()
        .executeTakeFirstOrThrow();
      const updated = await trx
        .updateTable('tasks')
        .set({ status: 'in_progress' })
        .where('id', '=', input.taskId)
        .returningAll()
        .executeTakeFirstOrThrow();
      return { outcome: 'started', run, task: updated };
    });
  } catch (error) {
    // Two starts at once: the partial unique index decides.
    if (!isUniqueViolation(error, 'runs_one_running_per_task')) throw error;
    const running = await db
      .selectFrom('runs')
      .select('id')
      .where('taskId', '=', input.taskId)
      .where('status', '=', 'running')
      .executeTakeFirst();
    return { outcome: 'already_running', runId: running?.id ?? '' };
  }
}

export async function setRunPid(db: Kysely<Database>, id: string, pid: number): Promise<void> {
  await db.updateTable('runs').set({ pid }).where('id', '=', id).execute();
}

export async function listRunsForTask(db: Kysely<Database>, taskId: string): Promise<Run[]> {
  return db.selectFrom('runs').selectAll().where('taskId', '=', taskId).orderBy('id', 'desc').execute();
}

/** Every run recorded for the project, app-started and external, linked or not, newest first. */
export async function listRunsForProject(db: Kysely<Database>, projectId: string): Promise<Run[]> {
  return db.selectFrom('runs').selectAll().where('projectId', '=', projectId).orderBy('startedAt', 'desc').orderBy('id', 'desc').execute();
}

export async function listRunningRuns(db: Kysely<Database>): Promise<Run[]> {
  return db.selectFrom('runs').selectAll().where('status', '=', 'running').orderBy('id').execute();
}

/** External runs ended because they went quiet without a final event. */
export async function listEndedExternalRuns(db: Kysely<Database>): Promise<Run[]> {
  return db.selectFrom('runs').selectAll().where('origin', '=', 'external').where('status', '=', 'failed')
    .where('endedWithoutFinalEvent', '=', true).orderBy('id').execute();
}

/** Sets such a run running again; false when it was not one (any more). */
export async function reopenExternalRun(db: Kysely<Database>, id: string): Promise<boolean> {
  const reopened = await db.updateTable('runs')
    .set({ status: 'running', finishedAt: null, failureReason: null, endedWithoutFinalEvent: false, lastActivityAt: sql<Date>`now()` })
    .where('id', '=', id).where('status', '=', 'failed').where('endedWithoutFinalEvent', '=', true)
    .executeTakeFirst();
  return reopened.numUpdatedRows > 0n;
}

/** Events after `after` (a sequence number), oldest first, at most `limit`. */
export async function listRunEventsAfter(db: Kysely<Database>, runId: string, after: number, limit: number): Promise<RunEvent[]> {
  const rows = await db
    .selectFrom('runEvents')
    // The naming plugin maps nested JSON keys too. Text keeps the runtime's versioned payload untouched.
    .select(['runId', 'sequence', 'schemaVersion', 'type', 'eventTime', 'readable', sql<string>`payload::text`.as('payload')])
    .where('runId', '=', runId)
    .where('sequence', '>', after)
    .orderBy('sequence')
    .limit(limit)
    .execute();
  return rows.map((row) => ({ ...row, payload: JSON.parse(row.payload) as unknown }));
}

const providerOf = (value: unknown): Provider | undefined => (value === 'claude' || value === 'codex' ? value : undefined);

/**
 * Stores read events and moves the read position past them, in one transaction, so a crash between the two
 * cannot skip or repeat lines. An event already stored with the same payload is skipped; one stored with a
 * different payload is a conflict (the file was rewritten) and is returned. The current provider follows
 * `attempt.started` and `provider.switched`.
 */
export async function storeRunEvents(
  db: Kysely<Database>,
  runId: string,
  events: ParsedEvent[],
  nextOffset: number,
  activityAt?: Date,
): Promise<{ conflicts: number[] }> {
  return db.transaction().execute(async (trx) => {
    const conflicts: number[] = [];
    let provider: Provider | undefined;
    for (const event of events) {
      const payload = JSON.stringify(event.payload);
      const inserted = await trx
        .insertInto('runEvents')
        .values({ runId, ...event, payload })
        .onConflict((oc) => oc.columns(['runId', 'sequence']).doNothing())
        .returning('sequence')
        .executeTakeFirst();
      if (inserted === undefined) {
        const same = await trx
          .selectFrom('runEvents')
          .select(sql<boolean>`payload = ${payload}::jsonb`.as('same'))
          .where('runId', '=', runId)
          .where('sequence', '=', event.sequence)
          .executeTakeFirstOrThrow();
        if (!same.same) conflicts.push(event.sequence);
        continue;
      }
      if (!event.readable) continue;
      if (event.type === 'attempt.started') provider = providerOf(event.payload['provider']) ?? provider;
      if (event.type === 'provider.switched') provider = providerOf(event.payload['to']) ?? provider;
    }
    await trx
      .updateTable('runs')
      .set((eb) => ({
        eventsOffset: String(nextOffset),
        eventsRead: eb('eventsRead', '+', events.length),
        lastEventAt: events.filter((event) => event.readable).at(-1)?.eventTime,
        ...(activityAt === undefined ? {} : { lastActivityAt: activityAt }),
        ...(provider === undefined ? {} : { provider }),
      }))
      .where('id', '=', runId)
      .execute();
    return { conflicts };
  });
}

/** Finishes a running run and, when given, sets its task's status, in one transaction. */
export async function completeRun(
  db: Kysely<Database>,
  id: string,
  result: RunResult,
  taskStatus: TaskStatus | undefined,
): Promise<Run | undefined> {
  return db.transaction().execute(async (trx) => {
    const run = await finishRun(trx, id, result);
    if (run !== undefined && run.taskId !== null && taskStatus !== undefined) {
      await trx.updateTable('tasks').set({ status: taskStatus }).where('id', '=', run.taskId).execute();
    }
    return run;
  });
}

/** The run's warnings with the new ones appended; one already on the run is not added again. */
const withWarnings = (warnings: readonly string[]) => sql<string[]>`warnings || ARRAY(
  SELECT warning FROM unnest(${[...warnings]}::text[]) WITH ORDINALITY AS added(warning, position)
  WHERE NOT (warning = ANY (warnings)) ORDER BY position)`;

/**
 * Records the task file the worker has read or written (its digest) and adds the warnings it gave to the run, so
 * a file damaged the same way twice shows its warning once.
 */
export async function recordTaskFile(db: Kysely<Database>, id: string, digest: string, warnings: readonly string[] = []): Promise<void> {
  await db.updateTable('runs').set({ taskFileDigest: digest, warnings: withWarnings(warnings) }).where('id', '=', id).execute();
}

export async function addRunWarnings(db: Kysely<Database>, id: string, warnings: readonly string[]): Promise<void> {
  if (warnings.length === 0) return;
  await db.updateTable('runs').set({ warnings: withWarnings(warnings) }).where('id', '=', id).execute();
}
