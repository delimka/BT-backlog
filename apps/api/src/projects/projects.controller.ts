import { Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { isUniqueViolation } from '../common/database-errors';
import { parseId } from '../common/input';
import { KYSELY } from '../database/database.module';
import type { Database, Project } from '../database/schema';
import { parseNewProject, parseProjectChanges } from './projects.input';
import { cancelProject, createProject, getProject, listProjects, updateProject } from './projects.repository';

/** Turns a duplicate project name into 409 naming the field; other errors pass through. */
function duplicateName(error: unknown, name: string | undefined): never {
  if (isUniqueViolation(error, 'projects_name_key')) {
    throw new ConflictException({
      statusCode: 409,
      error: 'Conflict',
      message: `name must be unique: a project named "${name ?? ''}" already exists`,
      field: 'name',
    });
  }
  throw error;
}

function found(project: Project | undefined, id: string): Project {
  if (project === undefined) throw new NotFoundException(`Project ${id} not found`);
  return project;
}

@Controller('projects')
export class ProjectsController {
  constructor(@Inject(KYSELY) private readonly db: Kysely<Database>) {}

  @Post()
  async create(@Body() body: unknown): Promise<Project> {
    const input = parseNewProject(body);
    return createProject(this.db, input).catch((error: unknown) => duplicateName(error, input.name));
  }

  @Get()
  async list(): Promise<Project[]> {
    return listProjects(this.db);
  }

  @Get(':id')
  async get(@Param('id') id: string): Promise<Project> {
    const projectId = parseId(id);
    return found(projectId === undefined ? undefined : await getProject(this.db, projectId), id);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: unknown): Promise<Project> {
    const projectId = parseId(id);
    if (projectId === undefined) return found(undefined, id);
    const changes = parseProjectChanges(body);
    const project = await updateProject(this.db, projectId, changes).catch((error: unknown) =>
      duplicateName(error, changes.name),
    );
    return found(project, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Param('id') id: string): Promise<Project> {
    const projectId = parseId(id);
    return found(projectId === undefined ? undefined : await cancelProject(this.db, projectId), id);
  }
}
