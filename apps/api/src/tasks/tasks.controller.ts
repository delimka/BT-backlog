import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import type { Kysely } from 'kysely';
import { DECIDED_BY_OWNER } from '../approvals/approvals.repository';
import { InputError, optionalText, parseId, readFields } from '../common/input';
import { KYSELY } from '../database/database.module';
import type { Database, Handoff, HandoffVersion, Task } from '../database/schema';
import { getHandoff, HANDOFF_FIELDS, listHandoffHistory, saveHandoff, type HandoffFields } from '../handoffs/handoffs.repository';
import { getProject } from '../projects/projects.repository';
import { parseMove, parseNewTask, parseTaskChanges, parseTaskFilter } from './tasks.input';
import { cancelTask, createTask, getTask, listTasks, moveTask, updateTask } from './tasks.repository';

function taskNotFound(id: string): NotFoundException {
  return new NotFoundException(`Task ${id} not found`);
}

function found(task: Task | undefined, id: string): Task {
  if (task === undefined) throw taskNotFound(id);
  return task;
}

@Controller('tasks')
export class TasksController {
  constructor(@Inject(KYSELY) private readonly db: Kysely<Database>) {}

  private async requireProject(projectId: string): Promise<void> {
    if ((await getProject(this.db, projectId)) === undefined) {
      throw new NotFoundException(`Project ${projectId} not found`);
    }
  }

  @Post()
  async create(@Body() body: unknown): Promise<Task> {
    const input = parseNewTask(body);
    await this.requireProject(input.projectId);
    return createTask(this.db, input);
  }

  /** `?projectId=&status=&role=`: tasks matching every given filter, in project and position order. */
  @Get()
  async list(@Query() query: unknown): Promise<Task[]> {
    const filter = parseTaskFilter(query);
    if (filter.projectId !== undefined) await this.requireProject(filter.projectId);
    return listTasks(this.db, filter);
  }

  @Get(':id')
  async get(@Param('id') id: string): Promise<Task> {
    const taskId = parseId(id);
    return found(taskId === undefined ? undefined : await getTask(this.db, taskId), id);
  }

  /**
   * The task's current handoff and the version it replaced; each is null when there is none (`handoff` is null
   * when none was saved yet).
   */
  @Get(':id/handoff')
  async handoff(@Param('id') id: string): Promise<{ handoff: Handoff | null; previous: HandoffVersion | null }> {
    const taskId = parseId(id);
    const task = found(taskId === undefined ? undefined : await getTask(this.db, taskId), id);
    const [handoff, previous] = await Promise.all([getHandoff(this.db, task.id), listHandoffHistory(this.db, task.id, 1)]);
    return { handoff: handoff ?? null, previous: previous[0] ?? null };
  }

  /**
   * Saves the owner's handoff, `{ "done": "...", "inProgress": "...", "nextSteps": "...", "howToVerify": "...",
   * "openQuestions": "..." }` (a missing field is empty). The version it replaces goes to the history. A handoff with
   * every field empty is refused, as it is from a run's task file. A local model's draft is saved only this way.
   */
  @Put(':id/handoff')
  async saveHandoff(@Param('id') id: string, @Body() body: unknown): Promise<Handoff> {
    const taskId = parseId(id);
    const task = found(taskId === undefined ? undefined : await getTask(this.db, taskId), id);
    const fields = readFields(body, 'handoff', HANDOFF_FIELDS);
    const handoff = Object.fromEntries(HANDOFF_FIELDS.map((field) => [field, optionalText(fields, field) ?? ''])) as unknown as HandoffFields;
    if (HANDOFF_FIELDS.every((field) => handoff[field] === '')) throw new InputError('done', 'Write at least one field of the handoff');
    return saveHandoff(this.db, task.id, { ...handoff, updatedBy: DECIDED_BY_OWNER });
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: unknown): Promise<Task> {
    const taskId = parseId(id);
    if (taskId === undefined) throw taskNotFound(id);
    return found(await updateTask(this.db, taskId, parseTaskChanges(body)), id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Param('id') id: string): Promise<Task> {
    const taskId = parseId(id);
    return found(taskId === undefined ? undefined : await cancelTask(this.db, taskId), id);
  }

  /** Body `{ "position": n }` (0-based). Returns the project's tasks in their new order. */
  @Post(':id/move')
  @HttpCode(200)
  async move(@Param('id') id: string, @Body() body: unknown): Promise<Task[]> {
    const taskId = parseId(id);
    if (taskId === undefined) throw taskNotFound(id);
    const result = await moveTask(this.db, taskId, parseMove(body));
    switch (result.outcome) {
      case 'moved':
        return result.tasks;
      case 'not_found':
        throw taskNotFound(id);
      case 'out_of_range':
        throw new InputError('position', `position must be between 0 and ${result.lastPosition}`);
    }
  }
}
