import { sql, type Kysely } from 'kysely';
import type { Database, Project } from '../database/schema';

export interface NewProject {
  name: string;
  repositoryPath: string;
  /** The folder the agent runtime runs in; null or absent uses the repository path. */
  workspacePath?: string | null;
}

export type ProjectChanges = Partial<NewProject>;

export async function createProject(db: Kysely<Database>, input: NewProject): Promise<Project> {
  return db.insertInto('projects').values(input).returningAll().executeTakeFirstOrThrow();
}

export async function getProject(db: Kysely<Database>, id: string): Promise<Project | undefined> {
  return db.selectFrom('projects').selectAll().where('id', '=', id).executeTakeFirst();
}

export async function listProjects(db: Kysely<Database>): Promise<Project[]> {
  return db.selectFrom('projects').selectAll().orderBy('name').execute();
}

/** Returns undefined for an unknown id. With no changes the project is returned as stored. */
export async function updateProject(
  db: Kysely<Database>,
  id: string,
  changes: ProjectChanges,
): Promise<Project | undefined> {
  if (Object.keys(changes).length === 0) {
    return getProject(db, id);
  }
  return db.updateTable('projects').set(changes).where('id', '=', id).returningAll().executeTakeFirst();
}

/**
 * Marks a project cancelled with the database clock. Cancelling again keeps the first cancellation time.
 * Returns undefined for an unknown id.
 */
export async function cancelProject(db: Kysely<Database>, id: string): Promise<Project | undefined> {
  const cancelled = await db
    .updateTable('projects')
    .set({ cancelledAt: sql<Date>`now()` })
    .where('id', '=', id)
    .where('cancelledAt', 'is', null)
    .returningAll()
    .executeTakeFirst();
  return cancelled ?? getProject(db, id);
}
