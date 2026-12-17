import { ConflictException, Inject, Injectable, Logger, NotFoundException, type OnModuleDestroy } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import { crossSettingProblems, type RunSettings } from '../config';
import { KYSELY } from '../database/database.module';
import type { Database, Run } from '../database/schema';
import { getHandoff, type HandoffFields } from '../handoffs/handoffs.repository';
import { getRun, listRunsForTask } from '../runs/runs.repository';
import { SettingsService } from '../settings/settings.service';
import { getTask } from '../tasks/tasks.repository';
import { chat, HelperError, type ChatMessage, type HelperErrorCode } from './ollama-client';
import { HANDOFF_FORMAT, handoffMessages, parseHandoffDraft, summaryMessages } from './prompts';

export type HelperJobKind = 'summary' | 'handoff';

/** The helper's one request: running, or the last one with its result, until the next request starts. */
export interface HelperJob {
  id: number;
  kind: HelperJobKind;
  /** The run being summarized, or the task whose handoff is drafted. */
  targetId: string;
  /** For a handoff draft: the run it was drafted from. */
  runId: string;
  model: string;
  state: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  outputTokens: number;
  maxOutputTokens: number;
  /** Whether the answer stopped at the output limit, so it may end mid-sentence. */
  cutAtLimit: boolean;
  error: { code: HelperErrorCode; message: string } | null;
  /** The handoff draft; never saved by the helper. */
  draft: HandoffFields | null;
}

export interface HelperStatus {
  enabled: boolean;
  model: string;
  job: HelperJob | null;
}

/** Why a request was refused (409), so the page can tell the cases apart. */
export type HelperRefusal = 'disabled' | 'busy' | 'not_finished' | 'no_run' | 'misconfigured';

function refuse(code: HelperRefusal, message: string): never {
  throw new ConflictException({ statusCode: 409, code, message });
}

/**
 * The local model helper (task 013): run summaries and handoff drafts from a model served by Ollama. One request at
 * a time per API process; it runs in the background, so other API requests are served meanwhile, and the page
 * follows it with `GET /helper` and can cancel it. A summary is stored with the run; a draft only returned.
 */
@Injectable()
export class HelperService implements OnModuleDestroy {
  private readonly logger = new Logger(HelperService.name);
  private job: HelperJob | null = null;
  private abort: AbortController | null = null;
  private nextId = 1;

  constructor(
    @Inject(KYSELY) private readonly db: Kysely<Database>,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  async status(): Promise<HelperStatus> {
    const settings = await this.settings.runSettings();
    return { enabled: settings.helperEnabled, model: settings.helperModel, job: this.job === null ? null : { ...this.job } };
  }

  /** The settings to use now; refuses while the helper is off, busy or its address is not allowed. */
  private async ready(): Promise<RunSettings> {
    const settings = await this.settings.runSettings();
    if (!settings.helperEnabled) refuse('disabled', 'The local model helper is off. Turn it on in Settings.');
    if (this.job?.state === 'running') {
      refuse('busy', `The local model is busy with ${this.job.kind === 'summary' ? `the summary of run ${this.job.targetId}` : `a handoff draft for task ${this.job.targetId}`}. Wait for it or cancel it.`);
    }
    const problem = crossSettingProblems(settings)[0];
    if (problem !== undefined) refuse('misconfigured', problem.message);
    return settings;
  }

  async summarizeRun(runId: string): Promise<HelperJob> {
    const settings = await this.ready();
    const run = await getRun(this.db, runId);
    if (run === undefined) throw new NotFoundException(`Run ${runId} not found`);
    if (run.status === 'running') refuse('not_finished', 'The run is still running. Summarize it when it has ended.');
    const events = await this.db.selectFrom('runEvents').select(['type', 'eventTime', 'payload']).where('runId', '=', run.id)
      .orderBy('sequence', 'desc').limit(settings.helperRunEvents).execute();
    const messages = summaryMessages(run, events.reverse(), settings.helperMaxInputChars);
    return this.begin('summary', run.id, run.id, settings, messages, undefined, async (text) => {
      const summary = text.trim();
      if (summary === '') throw new HelperError('malformed', 'The local model answered with no text.');
      await this.db.updateTable('runs').set({ summary, summaryModel: settings.helperModel, summaryAt: sql<Date>`now()` }).where('id', '=', run.id).execute();
      return null;
    });
  }

  async draftHandoff(taskId: string): Promise<HelperJob> {
    const settings = await this.ready();
    const task = await getTask(this.db, taskId);
    if (task === undefined) throw new NotFoundException(`Task ${taskId} not found`);
    const run: Run | undefined = (await listRunsForTask(this.db, task.id)).find((item) => item.status !== 'running');
    if (run === undefined) refuse('no_run', 'The task has no finished run to draft a handoff from.');
    const handoff = await getHandoff(this.db, task.id);
    const messages = handoffMessages(task, handoff, run, settings.helperMaxInputChars);
    return this.begin('handoff', task.id, run.id, settings, messages, HANDOFF_FORMAT, (text) => {
      const draft = parseHandoffDraft(text);
      if (draft === undefined) throw new HelperError('malformed', 'The local model did not answer with the five handoff fields. Try again, or try another model.');
      return Promise.resolve(draft);
    });
  }

  /** Cancels the running request, if `jobId` is still the one running; answers the status either way. */
  async cancel(jobId: number | undefined): Promise<HelperStatus> {
    if (this.job?.state === 'running' && (jobId === undefined || jobId === this.job.id)) this.abort?.abort();
    return this.status();
  }

  onModuleDestroy(): void {
    this.abort?.abort();
  }

  private begin(
    kind: HelperJobKind,
    targetId: string,
    runId: string,
    settings: RunSettings,
    messages: ChatMessage[],
    format: Record<string, unknown> | undefined,
    finish: (text: string) => Promise<HandoffFields | null>,
  ): HelperJob {
    // Checked again here: the reads above awaited, and another request may have started meanwhile.
    if (this.job?.state === 'running') refuse('busy', 'The local model is busy with another request. Wait for it or cancel it.');
    const job: HelperJob = {
      id: this.nextId++, kind, targetId, runId, model: settings.helperModel, state: 'running', startedAt: new Date().toISOString(),
      finishedAt: null, outputTokens: 0, maxOutputTokens: settings.helperMaxOutputTokens, cutAtLimit: false, error: null, draft: null,
    };
    const abort = new AbortController();
    this.job = job;
    this.abort = abort;
    this.logger.log(`Local model ${settings.helperModel} started: ${kind} ${targetId}`);
    void (async () => {
      try {
        const result = await chat({
          baseUrl: settings.helperUrl, model: settings.helperModel, messages, format,
          contextTokens: settings.helperContextTokens, maxOutputTokens: settings.helperMaxOutputTokens,
          timeoutMs: settings.helperTimeoutMs, signal: abort.signal,
          onProgress: (tokens) => { job.outputTokens = tokens; },
        });
        job.outputTokens = result.outputTokens;
        job.cutAtLimit = result.cutAtLimit;
        job.draft = await finish(result.text);
        job.state = 'done';
      } catch (error) {
        const failure = error instanceof HelperError ? error
          : new HelperError('failed', `The result could not be stored: ${error instanceof Error ? error.message : String(error)}`);
        job.error = { code: failure.code, message: failure.message };
        job.state = 'failed';
      } finally {
        job.finishedAt = new Date().toISOString();
        if (this.abort === abort) this.abort = null;
        this.logger.log(`Local model ${settings.helperModel} ${job.state}: ${kind} ${targetId}${job.error === null ? '' : ` (${job.error.code})`}`);
      }
    })();
    return { ...job };
  }
}
