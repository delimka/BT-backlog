import { DEFAULT_RUN_SETTINGS, type RunSettings } from './run-settings';
import { randomUUID } from 'node:crypto';
import type { SpawnOptions } from 'node:child_process';
import { join } from 'node:path';
import type { RunsConfig } from '../config';
import type { Provider } from '../database/vocabulary';

/**
 * Where a run's files live in the project repository. The runtime keeps its runs in `docs/.agent-runs/`, which its
 * `--init` adds to `.gitignore` together with `docs/HANDOFF.md`; the API writes only inside that ignored folder.
 */
export const HANDOFF_FILE = DEFAULT_RUN_SETTINGS.handoffFile;
export const RUNS_FOLDER = DEFAULT_RUN_SETTINGS.runsFolder;

export interface RunPaths {
  /** The runtime's `--run-id`: the run folder's name. */
  runId: string;
  runDirectory: string;
  eventsFile: string;
  /**
   * The backlog's own folder for the run, beside the runtime's (which the runtime must create itself): the task
   * file and the runtime's output. Kept after the run, so the last task file can be read by hand.
   */
  backlogDirectory: string;
  /** The runtime's own stdout and stderr. */
  logFile: string;
  taskFile: string;
  /** The task file relative to the repository, as the runtime's `--task` takes it. */
  taskFileArgument: string;
}

export function newRunPaths(repository: string, runId = `backlog-${randomUUID().replaceAll('-', '')}`, settings: RunSettings = DEFAULT_RUN_SETTINGS): RunPaths {
  const backlogArgument = [settings.runsFolder.replaceAll('\\', '/'), settings.backlogFolder, runId].join('/');
  return {
    runId,
    runDirectory: join(repository, settings.runsFolder, runId),
    eventsFile: join(repository, settings.runsFolder, runId, settings.eventsFile),
    backlogDirectory: join(repository, backlogArgument),
    logFile: join(repository, backlogArgument, settings.logFile),
    taskFile: join(repository, backlogArgument, settings.taskFile),
    taskFileArgument: `${backlogArgument}/${settings.taskFile}`,
  };
}

/** Variables the API itself uses. The agent's environment must not carry the database password. */
const PRIVATE_VARIABLES = /^(POSTGRES_|BT_|API_PORT$)/i;

export function runtimeEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !PRIVATE_VARIABLES.test(name)));
}

export interface RuntimeLaunch {
  command: string;
  args: string[];
  options: SpawnOptions;
}

/**
 * The runtime's command line (its `references/runner.md`): Node runs its TypeScript entry point directly. The
 * process is hidden (no console window on Windows) and detached, so it outlives an API restart; the worker then
 * resumes reading its events. Output goes to the log file descriptor.
 */
export function runtimeLaunch(
  runs: RunsConfig & { runtimeEntry: string },
  repository: string,
  paths: RunPaths,
  provider: Provider,
  logDescriptor: number,
  env: NodeJS.ProcessEnv = process.env,
): RuntimeLaunch {
  const args = [
    runs.runtimeEntry,
    '--workspace',
    repository,
    '--task',
    paths.taskFileArgument,
    '--start',
    provider,
    '--run-id',
    paths.runId,
    '--timeout',
    String(runs.timeoutSeconds),
  ];
  if (runs.profile !== null) args.push('--profile', runs.profile);
  return {
    command: process.execPath,
    args,
    options: {
      cwd: repository,
      env: runtimeEnvironment(env),
      stdio: ['ignore', logDescriptor, logDescriptor],
      detached: true,
      windowsHide: true,
    },
  };
}
