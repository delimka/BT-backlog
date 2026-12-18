'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { api, type ApiResult, type Task } from '../api/backlog-api';
import type { FormState } from '../forms/form-state';
import { cancelHelper, saveHandoff, startHandoffDraft, startRunSummary, type HelperJob, type HelperStatus } from '../helper/helper-api';
import { startRun } from '../runs/runs-api';
import { saveSetting } from '../settings/settings-api';

/**
 * Server actions behind every form. They call the API from the server; a 400 or 409 naming a field comes back as
 * that field's error, any other failure as a message for the whole form.
 */

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
}

function values(formData: FormData, names: readonly string[]): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, text(formData, name)]));
}

function failure(result: Extract<ApiResult<unknown>, { ok: false }>, submitted: Record<string, string>): FormState {
  if (result.field !== undefined && Object.hasOwn(submitted, result.field)) {
    return { status: 'error', errors: { [result.field]: result.message }, values: submitted };
  }
  return { status: 'error', errors: {}, message: result.message, values: submitted };
}

/** Every page reads the API on each request; refreshing the layout re-renders whatever is open. */
function refreshPages(): void {
  revalidatePath('/', 'layout');
}

const PROJECT_FIELDS = ['name', 'repositoryPath', 'workspacePath'] as const;

export async function startRunAction(taskId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const provider = text(formData, 'provider');
  if (provider !== 'claude' && provider !== 'codex') return { status: 'error', errors: { provider: 'Choose Claude or Codex.' }, values: { provider } };
  const result = await startRun(taskId, provider);
  if (!result.ok) return failure(result, { provider });
  refreshPages();
  redirect(`/runs/${result.data.run.id}`);
}

export async function createProjectAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const submitted = values(formData, PROJECT_FIELDS);
  const result = await api.createProject({
    name: submitted.name ?? '', repositoryPath: submitted.repositoryPath ?? '', workspacePath: submitted.workspacePath ?? '',
  });
  if (!result.ok) return failure(result, submitted);
  refreshPages();
  redirect(`/projects/${result.data.id}`);
}

export async function updateProjectAction(projectId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const submitted = values(formData, PROJECT_FIELDS);
  const result = await api.updateProject(projectId, submitted);
  if (!result.ok) return failure(result, submitted);
  refreshPages();
  return { status: 'saved', errors: {}, message: 'Project saved.', values: submitted };
}

export async function cancelProjectAction(projectId: string): Promise<void> {
  await api.cancelProject(projectId);
  refreshPages();
}

/** Saves one run-time setting, or with the "Use start value" button sets it back to its start value. */
export async function saveSettingAction(key: string, _previous: FormState, formData: FormData): Promise<FormState> {
  // Not named "reset": a control with that name would hide the form's reset(), which React calls after every action.
  const reset = text(formData, 'useDefault') === '1';
  const submitted = { value: text(formData, 'value') };
  const result = await saveSetting(key, reset ? null : submitted.value);
  if (!result.ok) {
    if (result.field === key) return { status: 'error', errors: { value: result.message }, values: submitted };
    // 409: the file is invalid or changed while saving. Refresh the page so the alert above the tabs shows the file's state.
    if (result.status === 409) refreshPages();
    return failure(result, submitted);
  }
  refreshPages();
  return {
    status: 'saved',
    errors: {},
    message: reset ? 'Back to the default. It applies from its next use, without a restart.' : 'Saved. It applies from its next use, without a restart.',
    values: {},
  };
}

const TASK_FIELDS = ['title', 'description', 'acceptanceCriteria', 'role', 'priority', 'status'] as const;

export async function createTaskAction(projectId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const submitted = values(formData, TASK_FIELDS);
  const result = await api.createTask({ projectId, ...submitted });
  if (!result.ok) return failure(result, submitted);
  refreshPages();
  redirect(`/projects/${projectId}`);
}

export async function updateTaskAction(taskId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const submitted = values(formData, TASK_FIELDS);
  const result = await api.updateTask(taskId, submitted);
  if (!result.ok) return failure(result, submitted);
  refreshPages();
  return { status: 'saved', errors: {}, message: 'Task saved.', values: submitted };
}

export type MoveResult = { ok: true; tasks: Task[] } | { ok: false; message: string };

/** Moves a task to `position` (0-based, within its project) and returns the project's tasks in their new order. */
export async function moveTaskAction(taskId: string, position: number): Promise<MoveResult> {
  const result = await api.moveTask(taskId, position);
  if (!result.ok) return { ok: false, message: result.message };
  refreshPages();
  return { ok: true, tasks: result.data };
}

const APPROVAL_FIELDS = ['request', 'evidence', 'statusOnApprove'] as const;

export async function requestApprovalAction(taskId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const submitted = values(formData, APPROVAL_FIELDS);
  const result = await api.requestApproval(taskId, submitted);
  if (!result.ok) return failure(result, submitted);
  refreshPages();
  return { status: 'saved', errors: {}, message: 'Approval requested. The task now waits for approval.', values: {} };
}

export async function decideApprovalAction(approvalId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const submitted = values(formData, ['decision', 'comment', 'status']);
  // The status choice applies to a rejection only; the API refuses it with an approval.
  const body: Record<string, string> = { decision: submitted.decision ?? '', comment: submitted.comment ?? '' };
  if (submitted.decision === 'rejected' && submitted.status !== undefined && submitted.status !== '') {
    body.status = submitted.status;
  }
  if (body.decision === '') {
    return { status: 'error', errors: { decision: 'Choose approve or reject.' }, values: submitted };
  }
  const result = await api.decideApproval(approvalId, body);
  if (!result.ok) return failure(result, submitted);
  refreshPages();
  return { status: 'saved', errors: {}, message: `Decision recorded: ${body.decision}.`, values: {} };
}

export type HelperStartResult = { ok: true; job: HelperJob } | { ok: false; message: string };

/** Asks the local model for a run summary or a handoff draft; the page then follows the request. */
export async function startHelperAction(kind: HelperJob['kind'], targetId: string): Promise<HelperStartResult> {
  const result = kind === 'summary' ? await startRunSummary(targetId) : await startHandoffDraft(targetId);
  return result.ok ? { ok: true, job: result.data } : { ok: false, message: result.message };
}

export type HelperCancelResult = { ok: true; status: HelperStatus } | { ok: false; message: string };

export async function cancelHelperAction(jobId: number): Promise<HelperCancelResult> {
  const result = await cancelHelper(jobId);
  return result.ok ? { ok: true, status: result.data } : { ok: false, message: result.message };
}

const HANDOFF_FIELDS = ['done', 'inProgress', 'nextSteps', 'howToVerify', 'openQuestions'] as const;

/** Saves the handoff form, which a local model's draft fills in; nothing is saved without it. */
export async function saveHandoffAction(taskId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const submitted = values(formData, HANDOFF_FIELDS);
  const result = await saveHandoff(taskId, {
    done: submitted.done ?? '', inProgress: submitted.inProgress ?? '', nextSteps: submitted.nextSteps ?? '',
    howToVerify: submitted.howToVerify ?? '', openQuestions: submitted.openQuestions ?? '',
  });
  if (!result.ok) return failure(result, submitted);
  refreshPages();
  return { status: 'saved', errors: {}, message: 'Handoff saved. The previous version is kept below it.', values: submitted };
}
