import type { Kysely } from 'kysely';
import type { Database, Project } from '../database/schema';

export interface NewProject {
  name: string;
  repositoryPath: string;
}

export async function createProject(db: Kysely<Database>, input: NewProject): Promise<Project> {
  return db.insertInto('projects').values(input).returningAll().executeTakeFirstOrThrow();
}

export async function getProject(db: Kysely<Database>, id: string): Promise<Project | undefined> {
  return db.selectFrom('projects').selectAll().where('id', '=', id).executeTakeFirst();
}

export async function listProjects(db: Kysely<Database>): Promise<Project[]> {
  return db.selectFrom('projects').selectAll().orderBy('name').execute();
}
