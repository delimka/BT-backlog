import { callApi, type Handoff } from '../api/backlog-api';

/** The local model helper's request as `GET /helper` returns it (apps/api/src/helper/helper.service.ts). */
export interface HelperJob {
  id: number;
  kind: 'summary' | 'handoff';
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
  cutAtLimit: boolean;
  error: { code: 'unreachable' | 'model_missing' | 'timeout' | 'cancelled' | 'malformed' | 'failed'; message: string } | null;
  draft: HandoffDraft | null;
}

export type HandoffDraft = Pick<Handoff, 'done' | 'inProgress' | 'nextSteps' | 'howToVerify' | 'openQuestions'>;

export interface HelperStatus {
  enabled: boolean;
  model: string;
  job: HelperJob | null;
}

const pathId = (id: string) => encodeURIComponent(id);

export const helperStatus = () => callApi<HelperStatus>('GET', '/helper');
export const startRunSummary = (runId: string) => callApi<HelperJob>('POST', `/runs/${pathId(runId)}/summary`);
export const startHandoffDraft = (taskId: string) => callApi<HelperJob>('POST', `/tasks/${pathId(taskId)}/handoff-draft`);
export const cancelHelper = (jobId: number) => callApi<HelperStatus>('POST', '/helper/cancel', { jobId });
/** Saves the owner's handoff; the version it replaces goes to the history. */
export const saveHandoff = (taskId: string, fields: HandoffDraft) => callApi<Handoff>('PUT', `/tasks/${pathId(taskId)}/handoff`, fields);
