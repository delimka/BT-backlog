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
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Kysely } from 'kysely';
import { CONFIG_FILE_NAME, RUNTIME_OUT_OF_USAGE_EXIT, runSettingsOf, settingPlace, type RunSettings } from '../config';
import { KYSELY } from '../database/database.module';
import type { Database, Run, Task } from '../database/schema';
import type { Provider, TaskStatus } from '../database/vocabulary';
import { getHandoff, HANDOFF_FIELDS, saveHandoff, sameHandoff } from '../handoffs/handoffs.repository';
import { mapStatus } from '../import/task-file';
import { lastLine, parseEventLine, readEventLines } from './run-events-file';
import { digest, invalidStatusWarning, NOT_STORED, readRunTaskFile, taskFileText, writeFileAtomic, type RunTaskFile } from './run-task-file';
import { newRunPaths, runThreshold, runtimeLaunch, writeRunProfile, type RunPaths, type RunThreshold } from './runtime-launch';
import { ExternalRunsScanner, externalRunnerAlive, processIsAlive } from './external-runs';
import { SettingsService } from '../settings/settings.service';
import {
  addRunWarnings,
  completeRun,
  getRun,
  listEndedExternalRuns,
  listRunningRuns,
  reopenExternalRun,
  recordTaskFile,
  setRunPid,
  startRun,
  storeRunEvents,
  type RunResult,
} from './runs.repository';

export const RUNS_CONFIG = Symbol('RUNS_CONFIG');

/** How the API starts runs; read at start (task 006). Everything else comes from the run-time settings. */
export interface RunsConfig {
  /** The runtime's entry point (`src/run-task.ts` in the runtime repository); null when runs are not set up. */
  runtimeEntry: string | null;
}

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
  private currentPoll: Promise<void> | undefined;
  private stopped = true;
  private lastScan = -Infinity;
  /** The run-time settings, read again at every poll and start, so a change applies without a restart. */
  private settings: RunSettings;
  private readonly discovery: ExternalRunsScanner;

  constructor(
    @Inject(KYSELY) private readonly db: Kysely<Database>,
    @Inject(RUNS_CONFIG) private readonly runs: RunsConfig,
    @Inject(SettingsService) private readonly config: SettingsService,
  ) {
    this.settings = runSettingsOf(config.start.values);
    this.discovery = new ExternalRunsScanner(db, (message) => this.logger.warn(message));
  }

  onApplicationBootstrap(): void {
    this.stopped = false;
    const tick = async () => {
      await this.poll();
      if (!this.stopped) {
        this.timer = setTimeout(() => void tick(), this.settings.pollIntervalMs);
        this.timer.unref();
      }
    };
    void tick(); // Discovery never delays API bootstrap.
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    await this.currentPoll;
    await this.discovery.close();
  }

  /** Starts a run in the project's run workspace with the settings in effect now. */
  async start(task: Task, repository: string, provider: Provider): Promise<StartedRun> {
    const settings = await this.config.runSettings();
    this.settings = settings;
    await this.followExternal(task, repository, settings);
    const runtimeEntry = this.runs.runtimeEntry;
    if (runtimeEntry === null) {
      throw new ServiceUnavailableException(`Runs are not set up: set ${settingPlace('runtimeEntry')} in ${CONFIG_FILE_NAME} to the runtime's src/run-task.ts and restart the API`);
    }
    if (!existsSync(join(repository, settings.handoffFile))) {
      throw new ConflictException(
        `The project's run workspace is not set up for runs: run "node <runtime>/src/run-task.ts --init" in ${repository}`,
      );
    }
    let threshold: RunThreshold;
    try {
      threshold = runThreshold(settings);
    } catch (error) {
      throw new ServiceUnavailableException(`The runtime could not be started: ${error instanceof Error ? error.message : String(error)}`);
    }
    const paths = newRunPaths(repository, undefined, settings);
    const result = await startRun(this.db, {
      taskId: task.id,
      startProvider: provider,
      permissionProfile: settings.agentProfile ?? settings.defaultProfileName,
      quotaThreshold: threshold.percent,
      quotaThresholdSource: threshold.source,
      runDirectory: paths.runDirectory,
      eventsFile: paths.eventsFile,
      logFile: paths.logFile,
      taskFile: paths.taskFile,
    });
    switch (result.outcome) {
      case 'task_not_found':
        throw new NotFoundException(`Task ${task.id} not found`);
      case 'already_running':
        throw await this.alreadyRunning(task, result.runId);
      case 'not_runnable':
        throw new ConflictException(`Task ${task.id} is ${result.status}; a run starts from todo, in_progress or waiting_for_quota`);
      case 'started':
        break;
    }
    const run = await this.launch(result.run, result.task, repository, paths, provider, runtimeEntry, settings);
    return { run, task: result.task };
  }

  /**
   * Registers every external run folder of the repository and reads the task's external runs, so a start sees an
   * external run that is still working and does not trip over one that has ended. Runs between worker passes.
   */
  private async followExternal(task: Task, repository: string, settings: RunSettings): Promise<void> {
    while (this.currentPoll !== undefined) await this.currentPoll;
    const work = (async () => {
      await this.discovery.scanRepository(repository, settings);
      const runs = await this.db.selectFrom('runs').selectAll().where('taskId', '=', task.id)
        .where('origin', '=', 'external').where('status', '=', 'running').execute();
      for (const run of runs) await this.follow(run);
    })();
    // Stored settled, so a pass waiting on it never sees this start's error.
    this.currentPoll = work.then(() => undefined, () => undefined).finally(() => { this.currentPoll = undefined; });
    await work;
  }

  private async alreadyRunning(task: Task, runId: string): Promise<ConflictException> {
    const run = runId === '' ? undefined : await getRun(this.db, runId);
    return new ConflictException(run?.origin === 'external'
      ? `Task ${task.id} has a run started outside the app that is still working (run ${run.id}, folder ${run.externalRunId}). Wait for it to end; its run page follows it.`
      : `Task ${task.id} already has a running run (${runId})`);
  }

  /** Writes the task file and starts the runtime. A launch that fails finishes the run as failed at once. */
  private async launch(
    run: Run,
    task: Task,
    repository: string,
    paths: RunPaths,
    provider: Provider,
    runtimeEntry: string,
    settings: RunSettings,
  ): Promise<Run> {
    let descriptor: number | undefined;
    try {
      mkdirSync(paths.backlogDirectory, { recursive: true });
      const text = taskFileText(task, provider, await getHandoff(this.db, task.id));
      writeFileAtomic(paths.taskFile, text);
      // The file as written is not a change to read back.
      await recordTaskFile(this.db, run.id, digest(text));
      // The app's own threshold goes into a copy of the profile; without it the profile is passed as it is.
      const appThreshold = settings.quotaThresholdPercent;
      if (settings.agentProfile !== null && appThreshold !== null) writeRunProfile(settings.agentProfile, paths.profileFile, appThreshold);
      descriptor = openSync(paths.logFile, 'w');
      const launch = runtimeLaunch({
        runtimeEntry,
        timeoutSeconds: settings.runTimeoutSeconds,
        quotaThresholdPercent: appThreshold,
        profile: settings.agentProfile === null ? null : appThreshold === null ? settings.agentProfile : paths.profileFile,
      }, repository, paths, provider, descriptor);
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

  /** One pass; discovery and following never overlap with another poll. */
  poll(): Promise<void> {
    if (this.currentPoll !== undefined) return this.currentPoll;
    this.currentPoll = this.pollOnce().finally(() => { this.currentPoll = undefined; });
    return this.currentPoll;
  }

  private async pollOnce(): Promise<void> {
    try {
      this.settings = await this.config.runSettings();
      if (Date.now() - this.lastScan >= this.settings.scanIntervalMs) {
        await this.discovery.scan(this.settings);
        this.lastScan = Date.now();
      }
      for (const run of await listRunningRuns(this.db)) {
        try { await this.follow(run); }
        catch (error) { this.logger.error(`Run ${run.id}: ${error instanceof Error ? error.message : String(error)}`); }
      }
      await this.reopenGrownExternalRuns();
    } catch (error) {
      this.logger.error(`Reading running runs failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async follow(run: Run): Promise<void> {
    if (run.eventsFile === null) return;
    // Whether the process had ended before the read: then every line it wrote is in this read.
    const local = this.started.get(run.id);
    const gone = run.origin === 'external' ? false : local !== undefined ? local.exited : run.pid === null
      ? Date.now() - run.startedAt.getTime() > this.settings.launchGraceMs : !processIsAlive(run.pid);
    let offset = Number(run.eventsOffset);
    let read = run.eventsRead;
    for (let batch = 0; batch < this.settings.eventChunksPerPoll; batch += 1) {
      const chunk = readEventLines(run.eventsFile, offset, this.settings.maxReadBytes);
      if (chunk.lines.length === 0) break;
      const now = new Date();
      const events = chunk.lines.map((line, index) => parseEventLine(line, read + index + 1, now));
      const { conflicts } = await storeRunEvents(this.db, run.id, events, chunk.nextOffset,
        run.origin === 'external' ? new Date(Math.min(Date.now(), (await stat(run.eventsFile)).mtimeMs)) : undefined);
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
    // A bounded pass may leave complete lines, including a final event, for the next poll.
    if (readEventLines(run.eventsFile, offset, this.settings.maxReadBytes).lines.length > 0) return;
    if (run.origin === 'external') {
      const current = (await getRun(this.db, run.id))!;
      const active = current.lastActivityAt !== null && Date.now() - current.lastActivityAt.getTime() < this.settings.externalIdleMs;
      if (active || (run.runDirectory !== null && await externalRunnerAlive(run.runDirectory, run.startedAt, this.settings))) return;
      await this.finish(run, { status: 'failed', finalMessage: null, commits: [], endedWithoutFinalEvent: true,
        failureReason: 'The external run ended without a final event. The last event time is shown above.' });
      return;
    }
    if (!gone) {
      await this.readTaskFile(run, false);
      return;
    }
    const exitCode = local?.exitCode ?? null;
    const output = local?.spawnError ?? lastLine(run.logFile ?? '', this.settings.logLineLimit, this.settings.logReadBytes);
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

  /**
   * An external run that went quiet without a live runner was ended without a final event; if its events file
   * has new complete lines later (a runner that was only slow, or continued the folder), the run is reopened and
   * followed again from where it stopped (QA 011, L3).
   */
  private async reopenGrownExternalRuns(): Promise<void> {
    for (const run of await listEndedExternalRuns(this.db)) {
      if (run.eventsFile === null) continue;
      if (readEventLines(run.eventsFile, Number(run.eventsOffset), this.settings.maxReadBytes).lines.length === 0) continue;
      if (await reopenExternalRun(this.db, run.id)) this.logger.log(`Run ${run.id}: new events after it ended without a final event; following it again`);
    }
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
            : exitCode === RUNTIME_OUT_OF_USAGE_EXIT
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
    if (run.origin === 'external' || run.taskFile === null || run.taskId === null) return undefined;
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
    if (run.origin === 'external') {
      await completeRun(this.db, run.id, result, undefined);
      return; // Historical external runs must not reset imported task state or write their task file.
    }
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
