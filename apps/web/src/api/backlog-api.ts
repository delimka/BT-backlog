import { apiBaseUrl, WebConfigError, webSettings } from '../config';
import type { Role, TaskPriority, TaskStatus } from './vocabulary';

/**
 * Calls to the backlog API, made from the Next.js server only (server components and server actions), so the
 * browser never talks to the API directly and the API needs no CORS. Every call returns a result instead of
 * throwing, so pages can show an error state and forms can show the API's field errors.
 */

export interface Project {
  id: string;
  name: string;
  repositoryPath: string;
  /** The folder the agent runtime runs in; null uses the repository path. */
  workspacePath: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Task {
  id: string;
  projectId: string;
  title: string;
  description: string;
  acceptanceCriteria: string;
  department: string;
  role: Role;
  priority: TaskPriority;
  status: TaskStatus;
  position: number;
  sourceFile: string | null;
  statusChangedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface Handoff {
  taskId: string;
  done: string;
  inProgress: string;
  nextSteps: string;
  howToVerify: string;
  openQuestions: string;
  updatedAt: string;
  updatedBy: string;
}

/** A handoff that a later save replaced. */
export interface HandoffVersion extends Handoff {
  replacedAt: string;
}

export interface Approval {
  id: string;
  taskId: string;
  request: string;
  evidence: string;
  statusOnApprove: TaskStatus;
  decision: 'approved' | 'rejected' | null;
  comment: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  statusAfterDecision: TaskStatus | null;
  createdAt: string;
}

export interface ApprovalWithTask extends Approval {
  taskTitle: string;
  taskStatus: TaskStatus;
  projectId: string;
  projectName: string;
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      /** HTTP status, or 0 when the API could not be reached or configured. */
      status: number;
      message: string;
      /** The input field the API named, for 400 and 409 answers about one field. */
      field?: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export async function callApi<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  body?: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiResult<T>> {
  let baseUrl: string;
  let timeoutMs: number;
  try {
    baseUrl = apiBaseUrl();
    timeoutMs = webSettings().apiTimeoutMs;
  } catch (error) {
    if (error instanceof WebConfigError) return { ok: false, status: 0, message: error.message };
    throw error;
  }

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      cache: 'no-store',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const timedOut = isRecord(error) && error.name === 'TimeoutError';
    return {
      ok: false,
      status: 0,
      message: timedOut ? 'The API did not answer in time.' : 'The API is not running or not reachable on this computer.',
    };
  }

  const json = await readJson(response);
  if (response.ok) return { ok: true, data: json as T };
  const message =
    isRecord(json) && typeof json.message === 'string' ? json.message : `The API answered with status ${response.status}.`;
  const field = isRecord(json) && typeof json.field === 'string' ? json.field : undefined;
  return field === undefined
    ? { ok: false, status: response.status, message }
    : { ok: false, status: response.status, message, field };
}

const id = (value: string) => encodeURIComponent(value);

export const api = {
  listProjects: () => callApi<Project[]>('GET', '/projects'),
  getProject: (projectId: string) => callApi<Project>('GET', `/projects/${id(projectId)}`),
  createProject: (input: { name: string; repositoryPath: string; workspacePath: string }) => callApi<Project>('POST', '/projects', input),
  updateProject: (projectId: string, input: { name?: string; repositoryPath?: string; workspacePath?: string }) =>
    callApi<Project>('PATCH', `/projects/${id(projectId)}`, input),
  cancelProject: (projectId: string) => callApi<Project>('POST', `/projects/${id(projectId)}/cancel`),

  listTasks: (filter: { projectId?: string | undefined; status?: string | undefined; role?: string | undefined }) => {
    const query = new URLSearchParams(
      Object.entries(filter).filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== ''),
    );
    return callApi<Task[]>('GET', `/tasks${query.size === 0 ? '' : `?${query.toString()}`}`);
  },
  getTask: (taskId: string) => callApi<Task>('GET', `/tasks/${id(taskId)}`),
  createTask: (input: Record<string, string>) => callApi<Task>('POST', '/tasks', input),
  updateTask: (taskId: string, input: Record<string, string>) => callApi<Task>('PATCH', `/tasks/${id(taskId)}`, input),
  moveTask: (taskId: string, position: number) => callApi<Task[]>('POST', `/tasks/${id(taskId)}/move`, { position }),
  getHandoff: (taskId: string) => callApi<{ handoff: Handoff | null; previous: HandoffVersion | null }>('GET', `/tasks/${id(taskId)}/handoff`),

  listApprovals: (filter: { taskId?: string; pending?: boolean }) => {
    const query = new URLSearchParams();
    if (filter.taskId !== undefined) query.set('taskId', filter.taskId);
    if (filter.pending !== undefined) query.set('pending', String(filter.pending));
    return callApi<ApprovalWithTask[]>('GET', `/approvals${query.size === 0 ? '' : `?${query.toString()}`}`);
  },
  requestApproval: (taskId: string, input: Record<string, string>) =>
    callApi<{ approval: Approval; task: Task }>('POST', `/tasks/${id(taskId)}/approvals`, input),
  decideApproval: (approvalId: string, input: Record<string, string>) =>
    callApi<{ approval: Approval; task: Task }>('POST', `/approvals/${id(approvalId)}/decide`, input),
};
