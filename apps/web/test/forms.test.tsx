import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApprovalRequestForm, DecisionForm } from '../src/forms/ApprovalForms';
import type { FormAction, FormState } from '../src/forms/form-state';
import { ProjectForm } from '../src/forms/ProjectForm';
import { NEW_TASK_VALUES, TaskForm } from '../src/forms/TaskForm';

afterEach(() => {
  cleanup();
});

function answering(state: FormState) {
  return vi.fn<FormAction>().mockResolvedValue(state);
}

function submittedData(action: ReturnType<typeof answering>): FormData {
  const call = action.mock.calls[0];
  if (call === undefined) throw new Error('the action was not called');
  return call[1];
}

describe('TaskForm', () => {
  it('sends every field and shows the API error next to the field it names', async () => {
    const action = answering({
      status: 'error',
      errors: { title: 'title must not be empty' },
      values: { ...NEW_TASK_VALUES, title: '  ', role: 'legal' },
    });
    render(<TaskForm action={action} formId="t" initial={NEW_TASK_VALUES} submitLabel="Create task" />);
    fireEvent.change(screen.getByLabelText('Title (required)'), { target: { value: '  ' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'legal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }));

    const title = await screen.findByLabelText('Title (required)');
    await waitFor(() => expect(title.getAttribute('aria-invalid')).toBe('true'));
    const errorId = title.getAttribute('aria-describedby');
    expect(errorId).toBe('t-title-error');
    expect(document.getElementById('t-title-error')?.textContent).toContain('title must not be empty');
    expect(screen.getByRole('alert').textContent).toContain('Title: title must not be empty');

    const data = submittedData(action);
    expect([...data.keys()].sort()).toEqual(['acceptanceCriteria', 'description', 'priority', 'role', 'status', 'title']);
    expect(data.get('role')).toBe('legal');
  });

  it('offers every status and the roles grouped by department', () => {
    render(<TaskForm action={answering({ status: 'idle', errors: {}, values: {} })} formId="t" initial={NEW_TASK_VALUES} submitLabel="Save" />);
    const status = screen.getByLabelText<HTMLSelectElement>('Status');
    expect([...status.options].map((option) => option.textContent)).toEqual([
      'To do',
      'In progress',
      'In review',
      'Waiting for approval',
      'Waiting for quota',
      'Done',
      'Cancelled',
    ]);
    const role = screen.getByLabelText<HTMLSelectElement>('Role');
    expect([...role.querySelectorAll('optgroup')].map((group) => group.label)).toEqual([
      'Management',
      'Product engineering',
      'Sales and marketing',
      'Documents and legal',
      'Finance',
    ]);
    expect(role.value).toBe('developer');
  });

  it('confirms a save', async () => {
    const action = answering({ status: 'saved', errors: {}, message: 'Task saved.', values: NEW_TASK_VALUES });
    render(<TaskForm action={action} formId="t" initial={{ ...NEW_TASK_VALUES, title: 'Existing' }} submitLabel="Save task" />);
    fireEvent.click(screen.getByRole('button', { name: 'Save task' }));
    expect(await screen.findByText('Task saved.')).toBeDefined();
  });
});

describe('ProjectForm', () => {
  it('shows a duplicate name error and keeps what was typed', async () => {
    const action = answering({
      status: 'error',
      errors: { name: 'name must be unique: a project named "Shop" already exists' },
      values: { name: 'Shop', repositoryPath: 'C:/dev/shop' },
    });
    render(<ProjectForm action={action} formId="p" submitLabel="Create project" />);
    fireEvent.change(screen.getByLabelText('Name (required)'), { target: { value: 'Shop' } });
    fireEvent.change(screen.getByLabelText('Repository path (required)'), { target: { value: 'C:/dev/shop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));

    expect((await screen.findByRole('alert')).textContent).toContain('already exists');
    expect(screen.getByLabelText<HTMLInputElement>('Name (required)').value).toBe('Shop');
    expect(screen.getByLabelText<HTMLInputElement>('Repository path (required)').value).toBe('C:/dev/shop');
    expect(screen.getByLabelText('Name (required)').getAttribute('aria-invalid')).toBe('true');
  });

  it('shows a failure that names no field as a form message', async () => {
    const action = answering({ status: 'error', errors: {}, message: 'The API is not running or not reachable on this computer.', values: {} });
    render(<ProjectForm action={action} formId="p" submitLabel="Create project" />);
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect((await screen.findByRole('alert')).textContent).toContain('not reachable');
  });
});

describe('ApprovalRequestForm', () => {
  it('sends request, evidence and the status after approval', async () => {
    const action = answering({ status: 'saved', errors: {}, message: 'Approval requested.', values: {} });
    render(<ApprovalRequestForm action={action} formId="a" />);
    fireEvent.change(screen.getByLabelText('Request (required)'), { target: { value: 'Merge?' } });
    fireEvent.change(screen.getByLabelText('Evidence'), { target: { value: 'https://example.test/pr/1' } });
    fireEvent.change(screen.getByLabelText('Status after approval'), { target: { value: 'done' } });
    fireEvent.click(screen.getByRole('button', { name: 'Request approval' }));

    expect(await screen.findByText('Approval requested.')).toBeDefined();
    const data = submittedData(action);
    expect(Object.fromEntries(data)).toEqual({ request: 'Merge?', evidence: 'https://example.test/pr/1', statusOnApprove: 'done' });
  });

  it('does not offer waiting for approval as the status after approval', () => {
    render(<ApprovalRequestForm action={answering({ status: 'idle', errors: {}, values: {} })} formId="a" />);
    const options = [...screen.getByLabelText<HTMLSelectElement>('Status after approval').options].map((option) => option.value);
    expect(options).not.toContain('waiting_for_approval');
  });
});

describe('DecisionForm', () => {
  it('asks for the status only when rejecting', () => {
    render(<DecisionForm action={answering({ status: 'idle', errors: {}, values: {} })} formId="d" statusOnApprove="done" />);
    expect(screen.queryByLabelText('Status after rejection')).toBeNull();
    fireEvent.click(screen.getByLabelText('Reject'));
    expect(screen.getByLabelText('Status after rejection')).toBeDefined();
    fireEvent.click(screen.getByLabelText('Approve (task goes to Done)'));
    expect(screen.queryByLabelText('Status after rejection')).toBeNull();
  });

  it('shows the missing comment error and keeps the request undecided', async () => {
    const action = answering({ status: 'error', errors: { comment: 'comment is required' }, values: { decision: 'approved', comment: '' } });
    render(<DecisionForm action={action} formId="d" statusOnApprove="todo" />);
    fireEvent.click(screen.getByLabelText('Approve (task goes to To do)'));
    fireEvent.click(screen.getByRole('button', { name: 'Record decision' }));
    expect((await screen.findByRole('alert')).textContent).toContain('comment is required');
    expect(screen.getByLabelText('Comment (required)').getAttribute('aria-invalid')).toBe('true');
    expect(submittedData(action).get('decision')).toBe('approved');
  });

  it('gives repeated controls names that start with the visible text and name the task', () => {
    render(<DecisionForm action={answering({ status: 'idle', errors: {}, values: {} })} formId="d" statusOnApprove="done" subject="Ship 0.1" />);
    expect(screen.getByRole('radio', { name: 'Reject: Ship 0.1' })).toBeDefined();
    expect(screen.getByRole('textbox', { name: 'Comment (required): Ship 0.1' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Record decision: Ship 0.1' })).toBeDefined();
  });

  it('replaces the form with the recorded decision', async () => {
    const action = answering({ status: 'saved', errors: {}, message: 'Decision recorded: rejected.', values: {} });
    render(<DecisionForm action={action} formId="d" statusOnApprove="todo" />);
    fireEvent.click(screen.getByLabelText('Reject'));
    fireEvent.change(screen.getByLabelText('Comment (required)'), { target: { value: 'Not now' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record decision' }));
    expect(await screen.findByText('Decision recorded: rejected.')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Record decision' })).toBeNull();
  });
});
