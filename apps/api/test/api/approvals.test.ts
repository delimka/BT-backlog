import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApi, type TestApi } from '../support/test-api';

// Approval endpoints (task 009) against a fresh, migrated test database (needs the Docker database).
let api: TestApi;
let projectId: string;

interface ApprovalBody {
  id: string;
  taskId: string;
  request: string;
  evidence: string;
  statusOnApprove: string;
  decision: string | null;
  comment: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  statusAfterDecision: string | null;
}

interface TaskBody {
  id: string;
  status: string;
}

async function createTask(title: string, status = 'in_progress'): Promise<TaskBody> {
  const response = await api.request('POST', '/tasks', { projectId, title, role: 'developer', status });
  expect(response.status).toBe(201);
  return response.body as TaskBody;
}

async function requestApproval(taskId: string, body: Record<string, unknown> = { request: 'Release?' }) {
  const response = await api.request('POST', `/tasks/${taskId}/approvals`, body);
  expect(response.status).toBe(201);
  return response.body as { approval: ApprovalBody; task: TaskBody };
}

beforeAll(async () => {
  api = await startTestApi(__dirname);
  const response = await api.request('POST', '/projects', { name: 'Approvals', repositoryPath: 'C:/dev/approvals' });
  projectId = (response.body as { id: string }).id;
});

afterAll(async () => {
  await api?.close();
});

describe('POST /tasks/:id/approvals', () => {
  it('creates a request with evidence and puts the task in waiting_for_approval', async () => {
    const task = await createTask('Ship 0.1');
    const { approval, task: updated } = await requestApproval(task.id, {
      request: ' Merge to main? ',
      evidence: 'qa/003-review.md\ncommit f53ba9c',
      statusOnApprove: 'done',
    });
    expect(approval).toMatchObject({
      taskId: task.id,
      request: 'Merge to main?',
      evidence: 'qa/003-review.md\ncommit f53ba9c',
      statusOnApprove: 'done',
      decision: null,
      comment: null,
      decidedBy: null,
    });
    expect(updated.status).toBe('waiting_for_approval');
    const read = await api.request('GET', `/tasks/${task.id}`);
    expect((read.body as TaskBody).status).toBe('waiting_for_approval');
  });

  it('defaults the status on approval to todo', async () => {
    const task = await createTask('Default status');
    const { approval } = await requestApproval(task.id);
    expect(approval.statusOnApprove).toBe('todo');
  });

  it('answers 409 while the task has a pending request', async () => {
    const task = await createTask('Twice');
    const { approval } = await requestApproval(task.id);
    const second = await api.request('POST', `/tasks/${task.id}/approvals`, { request: 'Again?' });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ statusCode: 409, approvalId: approval.id });
  });

  it.each([
    [{}, 'request', 'request is required'],
    [{ request: '   ' }, 'request', 'request must not be empty'],
    [{ request: 'R', statusOnApprove: 'waiting_for_approval' }, 'statusOnApprove', /^statusOnApprove must be one of/],
    [{ request: 'R', decision: 'approved' }, 'decision', 'decision is set by POST /approvals/:id/decide'],
    [{ request: 'R', extra: 1 }, 'extra', 'extra is not a known field'],
  ])('answers 400 for %j', async (body, field, message) => {
    const task = await createTask('Invalid request');
    const response = await api.request('POST', `/tasks/${task.id}/approvals`, body);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ field, message });
    expect(((await api.request('GET', `/tasks/${task.id}`)).body as TaskBody).status).toBe('in_progress');
  });

  it('answers 404 for an unknown task', async () => {
    expect((await api.request('POST', '/tasks/999999/approvals', { request: 'R' })).status).toBe(404);
    expect((await api.request('POST', '/tasks/abc/approvals', { request: 'R' })).status).toBe(404);
  });
});

describe('POST /approvals/:id/decide', () => {
  it('approves: stores decision, comment, time and owner, and moves the task to the requested status', async () => {
    const task = await createTask('Approve me');
    const { approval } = await requestApproval(task.id, { request: 'Done?', statusOnApprove: 'done' });
    const response = await api.request('POST', `/approvals/${approval.id}/decide`, { decision: 'approved', comment: ' Looks good ' });
    expect(response.status).toBe(200);
    const body = response.body as { approval: ApprovalBody; task: TaskBody };
    expect(body.approval).toMatchObject({
      decision: 'approved',
      comment: 'Looks good',
      decidedBy: 'owner',
      statusAfterDecision: 'done',
    });
    expect(body.approval.decidedAt).not.toBeNull();
    expect(body.task.status).toBe('done');
  });

  it('rejects to todo by default', async () => {
    const task = await createTask('Reject me');
    const { approval } = await requestApproval(task.id, { request: 'Spend?', statusOnApprove: 'done' });
    const response = await api.request('POST', `/approvals/${approval.id}/decide`, { decision: 'rejected', comment: 'Too early' });
    expect(response.status).toBe(200);
    expect((response.body as { task: TaskBody }).task.status).toBe('todo');
  });

  it('rejects to a status the owner picks', async () => {
    const task = await createTask('Reject to cancelled');
    const { approval } = await requestApproval(task.id);
    const response = await api.request('POST', `/approvals/${approval.id}/decide`, {
      decision: 'rejected',
      comment: 'Not needed',
      status: 'cancelled',
    });
    expect((response.body as { approval: ApprovalBody; task: TaskBody }).task.status).toBe('cancelled');
    expect((response.body as { approval: ApprovalBody }).approval.statusAfterDecision).toBe('cancelled');
  });

  it.each([
    [{ decision: 'approved' }, 'comment', 'comment is required'],
    [{ decision: 'approved', comment: '  ' }, 'comment', 'comment must not be empty'],
    [{ comment: 'Why' }, 'decision', 'decision is required'],
    [{ decision: 'maybe', comment: 'Why' }, 'decision', 'decision must be one of: approved, rejected'],
    [{ decision: 'approved', comment: 'Why', status: 'review' }, 'status', /^status can be picked only when rejecting/],
    [{ decision: 'rejected', comment: 'Why', status: 'nope' }, 'status', /^status must be one of/],
  ])('answers 400 for %j and leaves the request pending', async (body, field, message) => {
    const task = await createTask('Bad decision');
    const { approval } = await requestApproval(task.id);
    const response = await api.request('POST', `/approvals/${approval.id}/decide`, body);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ field, message });
    expect(((await api.request('GET', `/approvals/${approval.id}`)).body as ApprovalBody).decision).toBeNull();
  });

  it('answers 409 for a second decision and keeps the first', async () => {
    const task = await createTask('Decide twice');
    const { approval } = await requestApproval(task.id, { request: 'Go?', statusOnApprove: 'review' });
    await api.request('POST', `/approvals/${approval.id}/decide`, { decision: 'approved', comment: 'Yes' });
    const second = await api.request('POST', `/approvals/${approval.id}/decide`, { decision: 'rejected', comment: 'No' });
    expect(second.status).toBe(409);
    const stored = (await api.request('GET', `/approvals/${approval.id}`)).body as ApprovalBody;
    expect(stored).toMatchObject({ decision: 'approved', comment: 'Yes' });
    expect(((await api.request('GET', `/tasks/${task.id}`)).body as TaskBody).status).toBe('review');
  });

  it('allows a new request after the previous one is decided', async () => {
    const task = await createTask('Second round');
    const { approval } = await requestApproval(task.id);
    await api.request('POST', `/approvals/${approval.id}/decide`, { decision: 'rejected', comment: 'Fix first' });
    const again = await api.request('POST', `/tasks/${task.id}/approvals`, { request: 'Fixed, release?' });
    expect(again.status).toBe(201);
  });

  it('answers 404 for an unknown approval', async () => {
    const response = await api.request('POST', '/approvals/999999/decide', { decision: 'approved', comment: 'Yes' });
    expect(response.status).toBe(404);
  });
});

describe('GET /approvals', () => {
  it('lists pending requests with their task and project, oldest first', async () => {
    const first = await createTask('Pending one');
    const second = await createTask('Pending two');
    const a = (await requestApproval(first.id)).approval;
    const b = (await requestApproval(second.id)).approval;
    const response = await api.request('GET', '/approvals?pending=true');
    expect(response.status).toBe(200);
    const list = response.body as (ApprovalBody & { taskTitle: string; projectName: string })[];
    expect(list.every((item) => item.decision === null)).toBe(true);
    const ids = list.map((item) => item.id);
    expect(ids.indexOf(a.id)).toBeLessThan(ids.indexOf(b.id));
    expect(list.find((item) => item.id === a.id)).toMatchObject({ taskTitle: 'Pending one', projectName: 'Approvals' });
  });

  it('filters by task and answers 404 for an unknown task', async () => {
    const task = await createTask('Filtered');
    const { approval } = await requestApproval(task.id);
    const response = await api.request('GET', `/approvals?taskId=${task.id}`);
    expect((response.body as ApprovalBody[]).map((item) => item.id)).toEqual([approval.id]);
    expect((await api.request('GET', '/approvals?taskId=999999')).status).toBe(404);
    expect((await api.request('GET', '/approvals?pending=yes')).status).toBe(400);
  });
});
