import { Body, Controller, Get, Headers, Inject, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { Kysely } from 'kysely';
import { InputError, parseId, readFields, requiredOneOf } from '../common/input';
import { KYSELY } from '../database/database.module';
import type { Database, Run, RunEvent } from '../database/schema';
import { PROVIDERS } from '../database/vocabulary';
import { SettingsService } from '../settings/settings.service';
import { getTask } from '../tasks/tasks.repository';
import { workspaceOf } from './external-runs';
import { getRun, listRunEventsAfter, listRunsForProject, listRunsForTask } from './runs.repository';
import { RunsWorker, type StartedRun } from './runs.worker';
import { RunsStream } from './runs.stream';

function taskNotFound(id: string): NotFoundException {
  return new NotFoundException(`Task ${id} not found`);
}

function runNotFound(id: string): NotFoundException {
  return new NotFoundException(`Run ${id} not found`);
}

function parseAfter(value: unknown): number {
  if (value === undefined || value === '') return 0;
  const after = typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : Number.NaN;
  if (Number.isNaN(after)) throw new InputError('after', 'after must be a sequence number');
  return after;
}

@Controller()
export class RunsController {
  constructor(
    @Inject(KYSELY) private readonly db: Kysely<Database>,
    @Inject(RunsWorker) private readonly worker: RunsWorker,
    @Inject(RunsStream) private readonly streams: RunsStream,
    @Inject(SettingsService) private readonly config: SettingsService,
  ) {}

  /**
   * Starts the task with the given provider (the runtime may switch to the other one). 409 while the task has a
   * running run or is at a gate, or when its repository is not set up; 503 when runs are not configured.
   */
  @Post('tasks/:id/runs')
  async start(@Param('id') id: string, @Body() body: unknown): Promise<StartedRun> {
    const taskId = parseId(id);
    if (taskId === undefined) throw taskNotFound(id);
    const fields = readFields(body, 'run', ['provider']);
    const provider = requiredOneOf(fields, 'provider', PROVIDERS);
    const task = await getTask(this.db, taskId);
    if (task === undefined) throw taskNotFound(id);
    const project = await this.db
      .selectFrom('projects')
      .select(['repositoryPath', 'workspacePath'])
      .where('id', '=', task.projectId)
      .executeTakeFirstOrThrow();
    return this.worker.start(task, workspaceOf(project), provider);
  }

  /** The task's runs, newest first. */
  @Get('tasks/:id/runs')
  async listForTask(@Param('id') id: string): Promise<Run[]> {
    const taskId = parseId(id);
    if (taskId === undefined || (await getTask(this.db, taskId)) === undefined) throw taskNotFound(id);
    return listRunsForTask(this.db, taskId);
  }

  /** The project's runs, including runs started outside the app and runs not linked to a task, newest first. */
  @Get('projects/:id/runs')
  async listForProject(@Param('id') id: string): Promise<Run[]> {
    const projectId = parseId(id);
    const project = projectId === undefined ? undefined
      : await this.db.selectFrom('projects').select('id').where('id', '=', projectId).executeTakeFirst();
    if (project === undefined) throw new NotFoundException(`Project ${id} not found`);
    return listRunsForProject(this.db, project.id);
  }

  @Get('runs/:id')
  async get(@Param('id') id: string): Promise<Run> {
    const runId = parseId(id);
    const run = runId === undefined ? undefined : await getRun(this.db, runId);
    if (run === undefined) throw runNotFound(id);
    return run;
  }

  /**
   * Stored events after `after` (default 0), oldest first, at most the events page size; a reader asks again with
   * the last sequence number it has until a page comes back empty.
   */
  @Get('runs/:id/events')
  async events(@Param('id') id: string, @Query('after') after: unknown): Promise<RunEvent[]> {
    const run = await this.get(id);
    return listRunEventsAfter(this.db, run.id, parseAfter(after), (await this.config.runSettings()).eventsPageSize);
  }

  @Get('runs/:id/events/stream')
  async stream(
    @Param('id') id: string,
    @Query('after') after: unknown,
    @Headers('last-event-id') lastId: unknown,
    @Res() response: Response,
  ): Promise<void> {
    const cursor = parseAfter(lastId === undefined || lastId === '' ? after : lastId);
    const run = await this.get(id);
    await this.streams.follow(run.id, cursor, response);
  }
}
