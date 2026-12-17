import type { Kysely } from 'kysely';
import type { Dir } from 'node:fs';
import { opendir, readFile, stat } from 'node:fs/promises';
import { join, posix } from 'node:path';
import type { Database } from '../database/schema';
import { PROVIDERS, type Provider } from '../database/vocabulary';
import { sourceFileKey } from '../import/import-tasks';
import { parseEventLine, readEventLines } from './run-events-file';
import type { RunSettings } from './run-settings';

/** Windows paths compare independently of case and slash direction, including when tests run on Linux. */
export function pathKey(path: string): string {
  const slashes = path.replaceAll('\\', '/');
  const normalized = posix.normalize(slashes).replace(/\/$/, '');
  return process.platform === 'win32' || /^[a-z]:\//i.test(slashes) || slashes.startsWith('//')
    ? normalized.toLowerCase() : normalized;
}

export function processIsAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

const toSeconds = (time: number) => Math.floor(time / 1000);

/**
 * Whether the workspace's runner lock belongs to a live runner that could be writing this run: the lock names
 * a live process and was taken no later than the run started (the runtime takes one lock per workspace, before
 * `run.started`, at second precision). Signal 0 only checks existence; the app never stops or signals a run.
 */
export async function externalRunnerAlive(runDirectory: string, startedAt: Date, settings: RunSettings): Promise<boolean> {
  try {
    const lock: unknown = JSON.parse(await readFile(join(runDirectory, '..', settings.lockFile), 'utf8'));
    if (typeof lock !== 'object' || lock === null || !('pid' in lock) || typeof lock.pid !== 'number') return false;
    if ('started_utc' in lock && typeof lock.started_utc === 'string') {
      const taken = Date.parse(lock.started_utc);
      if (!Number.isNaN(taken) && toSeconds(taken) > toSeconds(startedAt.getTime())) return false;
    }
    return processIsAlive(lock.pid);
  } catch { return false; }
}

/** A folder that will never become a valid run: skipped with one warning. */
class InvalidRunFolder extends Error {}

interface Project { id: string; repositoryPath: string }

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Registers run folders the app did not create. Each pass reads at most `scanBatchSize` folders per runs folder
 * and continues where the previous pass stopped, so a workspace with many old runs never holds the worker.
 * Read only: nothing in a run folder is written, moved or deleted.
 */
export class ExternalRunsScanner {
  /** Folders that are invalid; warned once and not read again by this API process. */
  private readonly invalid = new Set<string>();
  /** Folders whose last read failed for another reason (busy, permissions): retried, warned once. */
  private readonly failing = new Set<string>();
  private readonly directories = new Map<string, Dir>();
  private scanning: Promise<void> | undefined;

  constructor(private readonly db: Kysely<Database>, private readonly warn: (message: string) => void) {}

  /** One bounded pass over every project's runs folder. Passes never overlap. */
  scan(settings: RunSettings): Promise<void> {
    if (this.scanning !== undefined) return this.scanning;
    this.scanning = this.scanRoots(settings).finally(() => { this.scanning = undefined; });
    return this.scanning;
  }

  /**
   * Reads every unregistered folder in one repository's runs folder, so a run start sees every external run of
   * its task. Registered and invalid folders cost one directory entry each.
   */
  async scanRepository(repository: string, settings: RunSettings): Promise<void> {
    await this.scanning;
    const projects = await this.projects();
    const root = join(repository, settings.runsFolder);
    let directory: Dir;
    try { directory = await opendir(root); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.warn(`Cannot scan ${root}: ${message(error)}`);
      return;
    }
    const recorded = await this.recorded();
    try {
      for await (const entry of directory) {
        if (entry.isDirectory()) await this.register(root, entry.name, projects, recorded, settings);
      }
    } catch (error) {
      this.warn(`Cannot scan ${root}: ${message(error)}`);
    }
  }

  async close(): Promise<void> {
    await this.scanning;
    await Promise.all([...this.directories.values()].map((dir) => dir.close().catch(() => undefined)));
    this.directories.clear();
  }

  private projects(): Promise<Project[]> {
    return this.db.selectFrom('projects').select(['id', 'repositoryPath']).orderBy('id').execute();
  }

  private async recorded(): Promise<Set<string>> {
    const rows = await this.db.selectFrom('runs').select('runDirectory').where('runDirectory', 'is not', null).execute();
    return new Set(rows.map((run) => pathKey(run.runDirectory!)));
  }

  private async scanRoots(settings: RunSettings): Promise<void> {
    const projects = await this.projects();
    const recorded = await this.recorded();
    // Several projects can share a repository (imported products of one workspace): read each runs folder once.
    const roots = new Map<string, string>();
    for (const project of projects) {
      const root = join(project.repositoryPath, settings.runsFolder);
      if (!roots.has(pathKey(root))) roots.set(pathKey(root), root);
    }
    for (const [key, root] of roots) {
      try {
        let directory = this.directories.get(key);
        if (directory === undefined) {
          directory = await opendir(root);
          this.directories.set(key, directory);
        }
        for (let count = 0; count < settings.scanBatchSize; count += 1) {
          const entry = await directory.read();
          if (entry === null) {
            // The next pass starts over and picks up folders created since this one began.
            this.directories.delete(key);
            await directory.close();
            break;
          }
          if (entry.isDirectory()) await this.register(root, entry.name, projects, recorded, settings);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.warn(`Cannot scan ${root}: ${message(error)}`);
        const open = this.directories.get(key);
        this.directories.delete(key);
        await open?.close().catch(() => undefined);
      }
    }
  }

  /** Registers one folder unless it is recorded, invalid or not started yet. Never throws. */
  private async register(root: string, name: string, projects: Project[], recorded: Set<string>, settings: RunSettings): Promise<void> {
    if (name === settings.backlogFolder) return;
    const folder = join(root, name);
    const key = pathKey(folder);
    if (recorded.has(key) || this.invalid.has(key)) return;
    try {
      if (await this.insert(root, folder, name, key, projects, settings)) recorded.add(key);
      this.failing.delete(key);
    } catch (error) {
      if (error instanceof InvalidRunFolder) {
        this.invalid.add(key);
        this.warn(`Skipping external run folder ${folder}: ${error.message}`);
      } else if (!this.failing.has(key)) {
        this.failing.add(key);
        this.warn(`Cannot read external run folder ${folder} yet, will retry: ${message(error)}`);
      }
    }
  }

  /** Returns false when the folder has no complete line yet: a new run is checked again on the next pass. */
  private async insert(root: string, folder: string, name: string, key: string, projects: Project[], settings: RunSettings): Promise<boolean> {
    const file = join(folder, settings.eventsFile);
    const chunk = readEventLines(file, 0, settings.maxReadBytes);
    if (chunk.lines.length === 0) {
      // Missing or still empty: the runtime writes `run.started` right after creating the folder.
      let present = true;
      try { await stat(file); } catch { present = false; }
      if (present || Date.now() - (await stat(folder)).mtimeMs < settings.externalIdleMs) return false;
      throw new InvalidRunFolder(`no ${settings.eventsFile}`);
    }
    const first = parseEventLine(chunk.lines[0]!, 1, new Date());
    if (!first.readable || first.type !== 'run.started') throw new InvalidRunFolder('the first event is not a readable run.started');
    const payload = first.payload;
    const workspace = payload['workspace'];
    const task = payload['task'];
    const providers = payload['providers'];
    const permissions = payload['permissions'];
    if (typeof workspace !== 'string' || typeof task !== 'string' || !Array.isArray(providers) || providers.length === 0 ||
        !providers.every((provider: unknown) => PROVIDERS.includes(provider as Provider)) ||
        typeof permissions !== 'object' || permissions === null || Array.isArray(permissions)) {
      throw new InvalidRunFolder('run.started lacks workspace, task, providers or permissions');
    }
    const rootKey = pathKey(root);
    const owners = projects.filter((project) => pathKey(join(project.repositoryPath, settings.runsFolder)) === rootKey);
    const linkable = owners.filter((project) => pathKey(project.repositoryPath) === pathKey(workspace));
    // The import stores <product>/tasks/<file> in lower case; the runtime reports the path within the workspace.
    const matched = linkable.length === 0 ? undefined : await this.db.selectFrom('tasks').select(['id', 'projectId'])
      .where('projectId', 'in', linkable.map((project) => project.id))
      .where('sourceFile', '=', sourceFileKey(task.replaceAll('\\', '/')))
      .orderBy('id').executeTakeFirst();
    const projectId = matched?.projectId ?? linkable[0]?.id ?? owners[0]?.id;
    if (projectId === undefined) return false; // The project was removed during the pass.
    const profile = payload['profile'];
    const profileName = typeof profile === 'object' && profile !== null && 'name' in profile && typeof profile.name === 'string'
      ? profile.name : settings.defaultProfileName;
    const modified = (await stat(file)).mtimeMs;
    await this.db.transaction().execute(async (trx) => {
      // Takes the task lock an app start takes, so a start and a registration see each other.
      if (matched !== undefined) await trx.selectFrom('tasks').select('id').where('id', '=', matched.id).forUpdate().execute();
      await trx.insertInto('runs').values({
        projectId, taskId: matched?.id ?? null, origin: 'external', externalRunId: name,
        directoryKey: key, runDirectory: folder, eventsFile: file,
        startProvider: providers[0] as Provider, provider: providers[0] as Provider,
        providerOrder: providers as string[], permissionProfile: profileName,
        permissions: JSON.stringify(permissions), startedAt: first.eventTime, lastEventAt: first.eventTime,
        lastActivityAt: new Date(Math.min(Date.now(), modified)),
      }).onConflict((conflict) => conflict.column('directoryKey').doNothing()).execute();
    });
    return true;
  }
}
