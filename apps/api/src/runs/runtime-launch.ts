import { randomUUID } from 'node:crypto';
import type { SpawnOptions } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { DEFAULT_RUN_SETTINGS, SETTINGS, type RunSettings } from '../config';
import type { Provider } from '../database/vocabulary';
import { writeFileAtomic } from './run-task-file';

/**
 * Where a run's files live in the run workspace. The runtime keeps its runs in the runs folder, which its `--init`
 * adds to `.gitignore` together with the shared handoff; the API writes only inside that ignored folder.
 */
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
  /** The task file relative to the workspace, as the runtime's `--task` takes it. */
  taskFileArgument: string;
  /** The agent profile written for this run when the app's settings name one. */
  profileFile: string;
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
    profileFile: join(repository, backlogArgument, settings.profileFile),
  };
}

/** Variables the API itself uses (every setting's, and the BT_ and POSTGRES_ families). The agent's environment must not carry the database password. */
const PRIVATE_PREFIXES = /^(POSTGRES_|BT_)/i;
const SETTING_VARIABLES = new Set(Object.values(SETTINGS).map((spec) => spec.env.toUpperCase()));

export function runtimeEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !PRIVATE_PREFIXES.test(name) && !SETTING_VARIABLES.has(name.toUpperCase())));
}

/** What a run is started with, from the run-time settings at the moment of the start. */
export interface LaunchOptions {
  runtimeEntry: string;
  /** Seconds each provider attempt may take (the runtime's `--timeout`). */
  timeoutSeconds: number;
  /** The usage threshold in percent; the runtime takes a share (0.85). */
  quotaThresholdPercent: number;
  /** The profile written for this run (`writeRunProfile`), or null to pass the threshold on the command line. */
  profile: string | null;
}

/**
 * Writes the agent profile for one run: the configured profile with the app's usage threshold. The runtime
 * refuses `--quota-threshold` next to a profile that sets one, so the threshold goes into the copy. Write folders
 * are relative to the profile's own folder, so they are made absolute in the copy.
 */
export function writeRunProfile(source: string, target: string, quotaThresholdPercent: number): void {
  let profile: unknown;
  try {
    profile = JSON.parse(readFileSync(source, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`The agent profile ${source} cannot be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof profile !== 'object' || profile === null || Array.isArray(profile)) {
    throw new Error(`The agent profile ${source} is not a JSON object`);
  }
  const copy: Record<string, unknown> = { ...(profile as Record<string, unknown>), quota_threshold: quotaThresholdPercent / 100 };
  const permissions = copy['permissions'];
  if (typeof permissions === 'object' && permissions !== null && !Array.isArray(permissions)) {
    const dirs = (permissions as Record<string, unknown>)['write_dirs'];
    if (Array.isArray(dirs)) {
      copy['permissions'] = {
        ...permissions,
        write_dirs: dirs.map((dir: unknown) => (typeof dir === 'string' && !isAbsolute(dir) ? resolve(dirname(source), dir) : dir)),
      };
    }
  }
  writeFileAtomic(target, `${JSON.stringify(copy, null, 2)}\n`);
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
  options: LaunchOptions,
  repository: string,
  paths: RunPaths,
  provider: Provider,
  logDescriptor: number,
  env: NodeJS.ProcessEnv = process.env,
): RuntimeLaunch {
  const args = [
    options.runtimeEntry,
    '--workspace',
    repository,
    '--task',
    paths.taskFileArgument,
    '--start',
    provider,
    '--run-id',
    paths.runId,
    '--timeout',
    String(options.timeoutSeconds),
  ];
  if (options.profile !== null) args.push('--profile', options.profile);
  else args.push('--quota-threshold', String(options.quotaThresholdPercent / 100));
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
