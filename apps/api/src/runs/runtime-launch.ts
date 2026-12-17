import { randomUUID } from 'node:crypto';
import type { SpawnOptions } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { DEFAULT_RUN_SETTINGS, SETTING_KEYS, settingSpec, type RunSettings } from '../config';
import type { Provider, QuotaThresholdSource } from '../database/vocabulary';
import type { ThresholdFallback } from '../settings/settings.repository';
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
const SETTING_VARIABLES = new Set(SETTING_KEYS.flatMap((key) => { const { env } = settingSpec(key); return env === undefined ? [] : [env.toUpperCase()]; }));

export function runtimeEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !PRIVATE_PREFIXES.test(name) && !SETTING_VARIABLES.has(name.toUpperCase())));
}

/** What a run is started with, from the run-time settings at the moment of the start. */
export interface LaunchOptions {
  runtimeEntry: string;
  /** Seconds each provider attempt may take (the runtime's `--timeout`). */
  timeoutSeconds: number;
  /** The app's usage threshold in percent, passed as `--quota-threshold` without a profile; null: not passed. */
  quotaThresholdPercent: number | null;
  /** The agent profile to pass: the configured one, or the copy with the app's threshold (`writeRunProfile`). */
  profile: string | null;
}

/** Reads an agent profile: a JSON object. The message names the file when it cannot be read. */
export function readProfile(source: string): Record<string, unknown> {
  let profile: unknown;
  try {
    profile = JSON.parse(readFileSync(source, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`The agent profile ${source} cannot be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof profile !== 'object' || profile === null || Array.isArray(profile)) {
    throw new Error(`The agent profile ${source} is not a JSON object`);
  }
  return profile as Record<string, unknown>;
}

/** Not settings: a share times this is a percentage, kept to this many decimals (0.955 is 95.5%). */
const PERCENT = 100;
const PERCENT_DECIMALS = 2;

/** The profile's `quota_threshold` (a share, 0.95) in percent, or null when it sets none or an invalid one. */
export function profileThresholdPercent(profile: Record<string, unknown>): number | null {
  const share = profile['quota_threshold'];
  return typeof share === 'number' && share > 0 && share <= 1 ? Number((share * PERCENT).toFixed(PERCENT_DECIMALS)) : null;
}

/** What decides the threshold while the app's setting is empty: the agent profile's value, or the runtime's default. */
export function thresholdFallback(agentProfile: string | null): ThresholdFallback {
  if (agentProfile === null) return { value: null, from: 'runtime', error: null };
  try {
    const value = profileThresholdPercent(readProfile(agentProfile));
    return { value, from: value === null ? 'runtime' : 'profile', error: null };
  } catch (error) {
    return { value: null, from: 'profile', error: error instanceof Error ? error.message : String(error) };
  }
}

/** The threshold a run uses and who set it, as the run page shows it. */
export interface RunThreshold {
  /** In percent; null when the runtime's own default applies (the app does not know it). */
  percent: number | null;
  source: QuotaThresholdSource;
}

/**
 * Decides the threshold of a run (owner decision 2026-12-17): the app's setting when the owner set it, otherwise
 * the agent profile's `quota_threshold`, otherwise the runtime's default. Throws when the profile cannot be read.
 */
export function runThreshold(settings: Pick<RunSettings, 'quotaThresholdPercent' | 'agentProfile'>): RunThreshold {
  if (settings.quotaThresholdPercent !== null) return { percent: settings.quotaThresholdPercent, source: 'app' };
  if (settings.agentProfile === null) return { percent: null, source: 'runtime' };
  const percent = profileThresholdPercent(readProfile(settings.agentProfile));
  return percent === null ? { percent: null, source: 'runtime' } : { percent, source: 'profile' };
}

/**
 * Writes the agent profile for one run: the configured profile with the app's usage threshold. The runtime
 * refuses `--quota-threshold` next to a profile that sets one, so the threshold goes into the copy. Write folders
 * are relative to the profile's own folder, so they are made absolute in the copy.
 */
export function writeRunProfile(source: string, target: string, quotaThresholdPercent: number): void {
  const copy: Record<string, unknown> = { ...readProfile(source), quota_threshold: quotaThresholdPercent / 100 };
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
  else if (options.quotaThresholdPercent !== null) args.push('--quota-threshold', String(options.quotaThresholdPercent / 100));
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
