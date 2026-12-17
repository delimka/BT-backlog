import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import type { Kysely } from 'kysely';
import { DEFAULT_RUN_SETTINGS, type RunSettings } from '../config';
import { isUniqueViolation } from '../common/database-errors';
import type { Database } from '../database/schema';
import { saveHandoff } from '../handoffs/handoffs.repository';
import { departmentOf } from '../tasks/tasks.input';
import { findTaskBySourceFile, insertTaskAtEnd } from '../tasks/tasks.repository';
import { parseTaskFile } from './task-file';

/**
 * One-time import of the studio's markdown task files (task 005). Every `tasks/*.md` file under the root becomes a
 * task in the project named after its product folder (`products/<product>/tasks/<file>.md`). The source files are
 * only read. A file already imported (same normalised source path) is skipped and never overwritten, so edits
 * made in the app survive a second run.
 *
 * A created project also gets its run workspace: the folder the agent runtime runs in, which holds the shared
 * handoff and the runs folder. In the studio layout that is the studio root above `products/`, not the product
 * folder. A project imported before it had a workspace gets one on the next import.
 */

export interface ImportedFile {
  file: string;
  sourceFile: string;
  project: string;
  taskId: string;
  mappings: string[];
}

export interface SkippedFile {
  file: string;
  sourceFile: string;
  reason: string;
}

export interface FailedFile {
  file: string;
  reason: string;
}

export interface ImportReport {
  root: string;
  found: number;
  created: ImportedFile[];
  skipped: SkippedFile[];
  failed: FailedFile[];
  /** Projects created by this run, by name. */
  projectsCreated: string[];
  /** Projects whose run workspace this run set, by name, with the workspace. */
  workspacesSet: string[];
}

/** The settings that name the runtime's files in a workspace. */
export type WorkspaceMarkers = Pick<RunSettings, 'handoffFile' | 'runsFolder'>;

/**
 * The run workspace of a product folder: the nearest folder above it that holds the runtime's shared handoff or
 * runs folder, else the import root.
 */
export function findWorkspace(productFolder: string, root: string, markers: WorkspaceMarkers): string {
  let current = dirname(resolve(productFolder));
  for (;;) {
    if (existsSync(join(current, markers.handoffFile)) || existsSync(join(current, markers.runsFolder))) return current;
    const parent = dirname(current);
    if (parent === current) return resolve(root);
    current = parent;
  }
}

const forwardSlashes = (path: string) => path.split(sep).join('/');

/** Handoffs written by the import name this author when the file names none. */
export const IMPORT_AUTHOR = 'import';

const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git', '.next', 'dist']);

/** Every `*.md` file directly inside a folder named `tasks`, under `root`, sorted by path. */
export async function findTaskFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  async function walk(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) await walk(path);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md') && basename(directory) === 'tasks') {
        found.push(path);
      }
    }
  }
  await walk(resolve(root));
  return found.sort((a, b) => a.localeCompare(b, 'en'));
}

/**
 * The stored source path: `<product>/tasks/<file>.md`, forward slashes, lower case. It does not depend on the
 * root the import was started from or on the drive letter, so a re-import matches it (QA 002, F3).
 */
export function sourceFileKey(file: string): string {
  const tasksDirectory = dirname(file);
  const product = basename(dirname(tasksDirectory));
  return [product, 'tasks', basename(file)].join('/').toLowerCase();
}

/** The product folder name, which becomes the project name. */
export function projectNameOf(file: string): string {
  return basename(dirname(dirname(file)));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function importTasks(db: Kysely<Database>, root: string, markers: WorkspaceMarkers = DEFAULT_RUN_SETTINGS): Promise<ImportReport> {
  const absoluteRoot = resolve(root);
  const files = await findTaskFiles(absoluteRoot);
  const report: ImportReport = {
    root: absoluteRoot, found: files.length, created: [], skipped: [], failed: [], projectsCreated: [], workspacesSet: [],
  };
  const projectIds = new Map<string, string>();

  /** The product's project, given a run workspace if it has none; created only when `create` is set. */
  async function projectIdFor(file: string, create = true): Promise<string | undefined> {
    const name = projectNameOf(file);
    const cached = projectIds.get(name);
    if (cached !== undefined) return cached;
    const existing = await db.selectFrom('projects').select(['id', 'workspacePath']).where('name', '=', name).executeTakeFirst();
    const productFolder = dirname(dirname(file));
    const workspace = forwardSlashes(findWorkspace(productFolder, absoluteRoot, markers));
    let id = existing?.id;
    if (id === undefined) {
      if (!create) return undefined;
      // The product folder stands in for the repository path; both can be changed in the app.
      const created = await db
        .insertInto('projects')
        .values({ name, repositoryPath: forwardSlashes(productFolder), workspacePath: workspace })
        .returning('id')
        .executeTakeFirstOrThrow();
      id = created.id;
      report.projectsCreated.push(name);
      report.workspacesSet.push(`${name}: ${workspace}`);
    } else if (existing?.workspacePath === null) {
      // Imported before projects had a run workspace; one set in the app is never replaced.
      await db.updateTable('projects').set({ workspacePath: workspace }).where('id', '=', id).where('workspacePath', 'is', null).execute();
      report.workspacesSet.push(`${name}: ${workspace}`);
    }
    projectIds.set(name, id);
    return id;
  }

  for (const file of files) {
    const shown = relative(absoluteRoot, file).split(sep).join('/');
    const sourceFile = sourceFileKey(file);
    try {
      if ((await findTaskBySourceFile(db, sourceFile)) !== undefined) {
        report.skipped.push({ file: shown, sourceFile, reason: 'already imported' });
        await projectIdFor(file, false);
        continue;
      }
      const parsed = parseTaskFile(await readFile(file, 'utf8'));
      if (!parsed.ok) {
        report.failed.push({ file: shown, reason: parsed.reason });
        continue;
      }
      const { task } = parsed;
      const projectId = (await projectIdFor(file))!;
      const taskId = await db.transaction().execute(async (trx) => {
        const created = await insertTaskAtEnd(trx, {
          projectId,
          title: task.title,
          description: task.description,
          acceptanceCriteria: task.acceptanceCriteria,
          department: departmentOf(task.role),
          role: task.role,
          priority: task.priority,
          status: task.status,
          sourceFile,
        });
        if (task.handoff !== undefined) {
          const { updatedBy, ...fields } = task.handoff;
          await saveHandoff(trx, created.id, { ...fields, updatedBy: updatedBy ?? IMPORT_AUTHOR });
        }
        return created.id;
      });
      report.created.push({ file: shown, sourceFile, project: projectNameOf(file), taskId, mappings: task.mappings });
    } catch (error) {
      // Two files that normalise to one path (case only), or a concurrent import.
      if (isUniqueViolation(error, 'tasks_source_file_key')) {
        report.skipped.push({ file: shown, sourceFile, reason: 'another file with the same normalised path was imported' });
      } else {
        report.failed.push({ file: shown, reason: errorMessage(error) });
      }
    }
  }
  return report;
}

/** The report as text: counts first, then every file with what was done to it. */
export function formatReport(report: ImportReport): string {
  const lines = [
    `Import from ${report.root}`,
    `Found ${report.found} task files: ${report.created.length} created, ${report.skipped.length} skipped, ${report.failed.length} failed.`,
  ];
  if (report.projectsCreated.length > 0) lines.push(`Projects created: ${report.projectsCreated.join(', ')}`);
  if (report.workspacesSet.length > 0) lines.push(`Run workspaces set: ${report.workspacesSet.join('; ')}`);
  if (report.created.length > 0) {
    lines.push('', 'Created:');
    for (const item of report.created) {
      lines.push(`  ${item.file} -> task ${item.taskId} in ${item.project}`);
      for (const mapping of item.mappings) lines.push(`      ${mapping}`);
    }
  }
  if (report.skipped.length > 0) {
    lines.push('', 'Skipped:');
    for (const item of report.skipped) lines.push(`  ${item.file}: ${item.reason}`);
  }
  if (report.failed.length > 0) {
    lines.push('', 'Failed:');
    for (const item of report.failed) lines.push(`  ${item.file}: ${item.reason}`);
  }
  return lines.join('\n');
}
