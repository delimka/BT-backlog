import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Kysely } from 'kysely';
import type { RunsConfig } from '../config';
import { KYSELY } from '../database/database.module';
import type { Database, Run, Task } from '../database/schema';
import type { Provider, TaskStatus } from '../database/vocabulary';
import { getHandoff, HANDOFF_FIELDS, saveHandoff, sameHandoff } from '../handoffs/handoffs.repository';
import { mapStatus } from '../import/task-file';
import { lastLine, parseEventLine, readEventLines } from './run-events-file';
import { digest, invalidStatusWarning, NOT_STORED, readRunTaskFile, taskFileText, writeFileAtomic, type RunTaskFile } from './run-task-file';
import { HANDOFF_FILE, newRunPaths, runtimeLaunch, type RunPaths } from './runtime-launch';
import {
  addRunWarnings,
  completeRun,
  getRun,
  listRunningRuns,
  recordTaskFile,
  setRunPid,
  startRun,
  storeRunEvents,
  type RunResult,
} from './runs.repository';

export const RUNS_CONFIG = Symbol('RUNS_CONFIG');

/** How often running runs' event files are read. The live view needs events within 2 seconds of being written. */
export const POLL_INTERVAL_MS = 500;
/** Runs without a profile are recorded with this name. */
export const DEFAULT_PROFILE_NAME = 'runtime default';
/** The runtime's exit code when every provider is out of usage. */
const OUT_OF_USAGE_EXIT = 75;

interface Started {
  child: ChildProcess;
  exitCode: number | null;
  exited: boolean;
  spawnError: string | null;
}

export interface StartedRun {
  run: Run;
  task: Task;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** A run without a process id after this long was being launched by an API process that has since stopped. */
const LAUNCH_GRACE_MS = 60_000;

function launchAbandoned(run: Run): boolean {
  return Date.now() - run.startedAt.getTime() > LAUNCH_GRACE_MS;
}

function commitLines(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return [];
    const { sha, subject } = item as { sha?: unknown; subject?: unknown };
    return typeof sha === 'string' ? [`${sha} ${typeof subject === 'string' ? subject : ''}`.trim()] : [];
  });
}

/**
 * Starts runs through the runtime and follows them: reads each running run's events.jsonl, stores its events in
 * order, follows the current provider, and finishes the run on the runtime's finish or failure event, or when
 * the runtime process is gone without one. State lives in the database, so after an API restart the worker
 * picks up where it stopped.
 */
@Injectable()
export class RunsWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Runs');
  private readonly started = new Map<string, Started>();
  /** Digest of each run's task file at the previous poll: a change is read once the file has stopped changing. */
  private readonly seen = new Map<string, string>();
  private timer: NodeJS.Timeout | undefined;
  private polling = false;

  constructor(
    @Inject(KYSELY) private readonly db: Kysely<Database>,
    @Inject(RUNS_CONFIG) private readonly runs: RunsConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.poll(), POLL_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    // The runtime processes are detached and keep running; the next API start resumes reading them.
    if (this.timer !== undefined) clearInterval(this.timer);
  }

  async start(task: Task, repository: string, provider: Provider): Promise<StartedRun> {
    const runtimeEntry = this.runs.runtimeEntry;
    if (runtimeEntry === null) {
      throw new ServiceUnavailableException('Runs are not set up: set BT_RUNTIME_ENTRY to the runtime\'s src/run-task.ts');
    }
    if (!existsSync(join(repository, HANDOFF_FILE))) {
      throw new ConflictException(
        `The project repository is not set up for runs: run "node <runtime>/src/run-task.ts --init" in ${repository}`,
      );
    }
    const paths = newRunPaths(repository);
    const result = await startRun(this.db, {
      taskId: task.id,
      startProvider: provider,
      permissionProfile: this.runs.profile ?? DEFAULT_PROFILE_NAME,
      runDirectory: paths.runDirectory,
      eventsFile: paths.eventsFile,
      logFile: paths.logFile,
      taskFile: paths.taskFile,
    });
    switch (result.outcome) {
      case 'task_not_found':
        throw new NotFoundException(`Task ${task.id} not found`);
      case 'already_running':
        throw new ConflictException(`Task ${task.id} already has a running run (${result.runId})`);
      case 'not_runnable':
        throw new ConflictException(`Task ${task.id} is ${result.status}; a run starts from todo, in_progress or waiting_for_quota`);
      case 'started':
        break;
    }
    const run = await this.launch(result.run, result.task, repository, paths, provider, runtimeEntry);
    return { run, task: result.task };
  }

  /** Writes the task file and starts the runtime. A launch that fails finishes the run as failed at once. */
  private async launch(
    run: Run,
    task: Task,
    repository: string,
    paths: RunPaths,
    provider: Provider,
    runtimeEntry: string,
  ): Promise<Run> {
    let descriptor: number | undefined;
    try {
      mkdirSync(paths.backlogDirectory, { recursive: true });
      const text = taskFileText(task, provider, await getHandoff(this.db, task.id));
      writeFileAtomic(paths.taskFile, text);
      // The file as written is not a change to read back.
      await recordTaskFile(this.db, run.id, digest(text));
      descriptor = openSync(paths.logFile, 'w');
      const launch = runtimeLaunch({ ...this.runs, runtimeEntry }, repository, paths, provider, descriptor);
      const child = spawn(launch.command, launch.args, launch.options);
      const started: Started = { child, exitCode: null, exited: false, spawnError: null };
      child.once('error', (error) => {
        started.spawnError = error.message;
        started.exited = true;
      });
      child.once('exit', (code) => {
        started.exitCode = code;
        started.exited = true;
      });
      child.unref();
      this.started.set(run.id, started);
      if (child.pid !== undefined) await setRunPid(this.db, run.id, child.pid);
      return (await getRun(this.db, run.id)) ?? run;
    } catch (error) {
      const reason = `The runtime could not be started: ${error instanceof Error ? error.message : String(error)}`;
      await completeRun(this.db, run.id, { status: 'failed', finalMessage: null, commits: [], failureReason: reason }, 'todo');
      throw new ServiceUnavailableException(reason);
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
    }
  }

  /** One pass over the running runs. Passes never overlap. */
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      for (const run of await listRunningRuns(this.db)) {
        try {
          await this.follow(run);
        } catch (error) {
          this.logger.error(`Run ${run.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } catch (error) {
      this.logger.error(`Reading running runs failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.polling = false;
    }
  }

  private async follow(run: Run): Promise<void> {
    if (run.eventsFile === null) return;
    // Whether the process had ended before the read: then every line it wrote is in this read.
    const local = this.started.get(run.id);
    const gone = local !== undefined ? local.exited : run.pid === null ? launchAbandoned(run) : !isAlive(run.pid);
    let offset = Number(run.eventsOffset);
    let read = run.eventsRead;
    for (;;) {
      const chunk = readEventLines(run.eventsFile, offset);
      if (chunk.lines.length === 0) break;
      const now = new Date();
      const events = chunk.lines.map((line, index) => parseEventLine(line, read + index + 1, now));
      const { conflicts } = await storeRunEvents(this.db, run.id, events, chunk.nextOffset);
      offset = chunk.nextOffset;
      read += events.length;
      if (conflicts.length > 0) {
        await this.finish(run, {
          status: 'failed',
          finalMessage: null,
          commits: [],
          failureReason: `Events ${conflicts.join(', ')} differ from the ones stored earlier; the events file was rewritten`,
        });
        return;
      }
      const end = events.find((event) => event.readable && (event.type === 'run.finished' || event.type === 'run.failed'));
      if (end !== undefined) {
        await this.finishFromEvent(run, end.type, end.payload);
        return;
      }
    }
    if (!gone) {
      await this.readTaskFile(run, false);
      return;
    }
    const exitCode = local?.exitCode ?? null;
    const output = local?.spawnError ?? lastLine(run.logFile ?? '');
    await this.finish(run, {
      status: 'failed',
      finalMessage: null,
      commits: [],
      exitCode,
      failureReason:
        `The runtime ended without a finish event` +
        (exitCode === null ? '' : ` (exit code ${exitCode})`) +
        (output === null ? '' : `: ${output}`),
    });
  }

  private async finishFromEvent(run: Run, type: string, payload: Record<string, unknown>): Promise<void> {
    const exitCode = typeof payload['exit_code'] === 'number' ? payload['exit_code'] : null;
    if (type === 'run.failed') {
      await this.finish(run, {
        status: 'failed',
        finalMessage: null,
        commits: [],
        exitCode,
        failureReason: typeof payload['error'] === 'string' ? payload['error'] : 'The runtime reported a failure',
      });
      return;
    }
    const reported = typeof payload['status'] === 'string' ? payload['status'] : undefined;
    await this.finish(
      run,
      {
        status: exitCode === 0 ? 'succeeded' : 'failed',
        finalMessage: typeof payload['final_message'] === 'string' ? payload['final_message'] : null,
        commits: commitLines(payload['commits']),
        exitCode,
        failureReason:
          exitCode === 0
            ? null
            : exitCode === OUT_OF_USAGE_EXIT
              ? 'Both providers are out of usage'
              : `The runtime finished with exit code ${String(exitCode)}`,
      },
      reported,
    );
  }

  /**
   * Reads the handoff and status the agent left in the run's task file, when the file has changed since it was
   * last read. During the run a change is read once the file is the same at two polls in a row, so a file caught
   * half written is not taken for a damaged one; at the end (`final`) it is read at once. A good handoff that
   * differs from the stored one replaces it (the stored one goes to the history); problems become run warnings.
   */
  private async readTaskFile(run: Run, final: boolean): Promise<RunTaskFile | undefined> {
    if (run.taskFile === null) return undefined;
    let text: string;
    try {
      text = readFileSync(run.taskFile, 'utf8');
    } catch (error) {
      if (final) {
        const reason = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error));
        await addRunWarnings(this.db, run.id, [`The task file could not be read at the end of the run (${reason}); the handoff was not updated.`]);
      }
      return undefined;
    }
    const fileDigest = digest(text);
    const read = readRunTaskFile(text);
    if (fileDigest === run.taskFileDigest) return read;
    const previous = this.seen.get(run.id);
    this.seen.set(run.id, fileDigest);
    if (!final && previous !== fileDigest) return undefined;

    const warnings = [...read.warnings];
    const handoff = read.handoff;
    if (handoff !== undefined) {
      const stored = await getHandoff(this.db, run.taskId);
      if (HANDOFF_FIELDS.every((field) => handoff[field] === '')) {
        // Clearing every field loses the handoff; an empty one is never stored.
        if (stored !== undefined && !sameHandoff(stored, handoff)) warnings.push(`The task file's handoff is empty; ${NOT_STORED}.`);
      } else if (stored === undefined || !sameHandoff(stored, handoff)) {
        // The provider working when the change was seen; it follows the switches already stored.
        const author = (await getRun(this.db, run.id))?.provider ?? run.provider;
        await saveHandoff(this.db, run.taskId, { ...handoff, updatedBy: author });
      }
    }
    await recordTaskFile(this.db, run.id, fileDigest, warnings);
    run.taskFileDigest = fileDigest;
    return read;
  }

  /**
   * Finishes the run after reading its task file a last time. The task takes the status the runtime reported,
   * else the one in the task file, if it is one of the app's statuses; an invalid status is ignored with a
   * warning, and with no valid status the task goes back to `todo`.
   */
  private async finish(run: Run, result: RunResult, reported?: string): Promise<void> {
    const file = await this.readTaskFile(run, true);
    let status: TaskStatus | undefined;
    if (reported !== undefined) {
      const mapped = mapStatus(reported);
      if (mapped.mapping === undefined) status = mapped.status;
      else await addRunWarnings(this.db, run.id, [invalidStatusWarning(reported)]);
    }
    await completeRun(this.db, run.id, result, status ?? file?.status ?? 'todo');
    this.started.delete(run.id);
    this.seen.delete(run.id);
  }
}
