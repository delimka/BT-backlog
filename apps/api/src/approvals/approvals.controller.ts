import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import type { Kysely } from 'kysely';
import { parseId } from '../common/input';
import { KYSELY } from '../database/database.module';
import type { Approval, Database, Task } from '../database/schema';
import { getTask } from '../tasks/tasks.repository';
import { parseApprovalFilter, parseDecision, parseNewApproval } from './approvals.input';
import {
  decideAndApply,
  getApproval,
  listApprovals,
  requestApproval,
  type ApprovalWithTask,
} from './approvals.repository';

function approvalNotFound(id: string): NotFoundException {
  return new NotFoundException(`Approval ${id} not found`);
}

function taskNotFound(id: string): NotFoundException {
  return new NotFoundException(`Task ${id} not found`);
}

export interface ApprovalAndTask {
  approval: Approval;
  task: Task;
}

@Controller()
export class ApprovalsController {
  constructor(@Inject(KYSELY) private readonly db: Kysely<Database>) {}

  /** Creates a request and sets the task to `waiting_for_approval`. 409 while the task has a pending request. */
  @Post('tasks/:id/approvals')
  async create(@Param('id') id: string, @Body() body: unknown): Promise<ApprovalAndTask> {
    const taskId = parseId(id);
    if (taskId === undefined) throw taskNotFound(id);
    const input = parseNewApproval(body);
    const result = await requestApproval(this.db, { taskId, ...input });
    switch (result.outcome) {
      case 'created':
        return { approval: result.approval, task: result.task };
      case 'task_not_found':
        throw taskNotFound(id);
      case 'already_pending':
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: `Task ${id} already has a pending approval request (${result.approvalId}); decide it first`,
          approvalId: result.approvalId,
        });
    }
  }

  /** `?taskId=&pending=true|false`: pending requests first (oldest first), then decided ones (newest first). */
  @Get('approvals')
  async list(@Query() query: unknown): Promise<ApprovalWithTask[]> {
    const filter = parseApprovalFilter(query);
    if (filter.taskId !== undefined && (await getTask(this.db, filter.taskId)) === undefined) {
      throw taskNotFound(filter.taskId);
    }
    return listApprovals(this.db, filter);
  }

  @Get('approvals/:id')
  async get(@Param('id') id: string): Promise<Approval> {
    const approvalId = parseId(id);
    const approval = approvalId === undefined ? undefined : await getApproval(this.db, approvalId);
    if (approval === undefined) throw approvalNotFound(id);
    return approval;
  }

  /**
   * Body `{ decision, comment, status? }`. Approve moves the task to the status the request names; reject to
   * `status` or `todo`. A decided request answers 409.
   */
  @Post('approvals/:id/decide')
  @HttpCode(200)
  async decide(@Param('id') id: string, @Body() body: unknown): Promise<ApprovalAndTask> {
    const approvalId = parseId(id);
    if (approvalId === undefined) throw approvalNotFound(id);
    const result = await decideAndApply(this.db, approvalId, parseDecision(body));
    switch (result.outcome) {
      case 'decided':
        return { approval: result.approval, task: result.task };
      case 'not_found':
        throw approvalNotFound(id);
      case 'already_decided':
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: `Approval ${id} was already ${result.approval.decision ?? 'decided'}; a decision is final`,
        });
    }
  }
}
