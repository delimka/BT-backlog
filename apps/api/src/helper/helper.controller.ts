import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post } from '@nestjs/common';
import { InputError, parseId, readFields } from '../common/input';
import { HelperService, type HelperJob, type HelperStatus } from './helper.service';

function notFound(what: string, id: string): NotFoundException {
  return new NotFoundException(`${what} ${id} not found`);
}

/**
 * The local model helper (task 013). Starting answers 202 at once with the request; `GET /helper` follows it. 409
 * with `code` when the helper is off (`disabled`), busy with another request (`busy`), the run is still running
 * (`not_finished`), the task has no finished run (`no_run`) or the address is not allowed (`misconfigured`).
 */
@Controller()
export class HelperController {
  constructor(@Inject(HelperService) private readonly helper: HelperService) {}

  /** Whether the helper is on, the model, and the running or last request with its result or error. */
  @Get('helper')
  status(): Promise<HelperStatus> {
    return this.helper.status();
  }

  /** Summarizes a finished run; the summary is stored with the run, replacing an earlier one. */
  @Post('runs/:id/summary')
  @HttpCode(202)
  summarize(@Param('id') id: string): Promise<HelperJob> {
    const runId = parseId(id);
    if (runId === undefined) throw notFound('Run', id);
    return this.helper.summarizeRun(runId);
  }

  /** Drafts the task's handoff from its latest finished run. The draft is only returned, never saved. */
  @Post('tasks/:id/handoff-draft')
  @HttpCode(202)
  draft(@Param('id') id: string): Promise<HelperJob> {
    const taskId = parseId(id);
    if (taskId === undefined) throw notFound('Task', id);
    return this.helper.draftHandoff(taskId);
  }

  /** Body `{ "jobId": n }`: cancels that request while it runs (without `jobId`, the running one). */
  @Post('helper/cancel')
  @HttpCode(200)
  cancel(@Body() body: unknown): Promise<HelperStatus> {
    const fields = readFields(body ?? {}, 'body', ['jobId']);
    const jobId = fields['jobId'];
    if (jobId !== undefined && (typeof jobId !== 'number' || !Number.isSafeInteger(jobId) || jobId < 1)) {
      throw new InputError('jobId', 'jobId must be a positive whole number');
    }
    return this.helper.cancel(jobId);
  }
}
