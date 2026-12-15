'use client';

import { useActionState } from 'react';
import {
  DEPARTMENT_LABELS,
  PRIORITY_LABELS,
  ROLES_BY_DEPARTMENT,
  STATUS_LABELS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  roleLabel,
  type Department,
} from '../api/vocabulary';
import { FormMessages, SelectField, SubmitButton, TextArea, TextField } from './fields';
import { INITIAL_FORM_STATE, type FormAction } from './form-state';

const LABELS = {
  title: 'Title',
  description: 'Description',
  acceptanceCriteria: 'Acceptance criteria',
  role: 'Role',
  priority: 'Priority',
  status: 'Status',
};

type TaskField = keyof typeof LABELS;

export type TaskFormValues = Record<TaskField, string>;

export const NEW_TASK_VALUES: TaskFormValues = {
  title: '',
  description: '',
  acceptanceCriteria: '',
  role: 'developer',
  priority: 'medium',
  status: 'todo',
};

const ROLE_GROUPS = (Object.keys(ROLES_BY_DEPARTMENT) as Department[]).map((department) => ({
  label: DEPARTMENT_LABELS[department],
  options: ROLES_BY_DEPARTMENT[department].map((role) => ({ value: role, label: roleLabel(role) })),
}));
const PRIORITY_OPTIONS = TASK_PRIORITIES.map((priority) => ({ value: priority, label: PRIORITY_LABELS[priority] }));
const STATUS_OPTIONS = TASK_STATUSES.map((status) => ({ value: status, label: STATUS_LABELS[status] }));

export interface TaskFormProps {
  action: FormAction;
  formId: string;
  initial: TaskFormValues;
  submitLabel: string;
  autoFocus?: boolean;
}

/** Create or edit a task. Every field is sent; the API's error for a field appears below it. */
export function TaskForm({ action, formId, initial, submitLabel, autoFocus = false }: TaskFormProps) {
  const [state, formAction] = useActionState(action, INITIAL_FORM_STATE);
  const value = (field: TaskField) => state.values[field] ?? initial[field];
  return (
    <form action={formAction} noValidate className="form">
      <FormMessages state={state} formId={formId} labels={LABELS} />
      <TextField
        formId={formId}
        name="title"
        label={LABELS.title}
        defaultValue={value('title')}
        error={state.errors.title}
        required
        autoFocus={autoFocus}
      />
      <TextArea
        formId={formId}
        name="description"
        label={LABELS.description}
        defaultValue={value('description')}
        error={state.errors.description}
        rows={8}
      />
      <TextArea
        formId={formId}
        name="acceptanceCriteria"
        label={LABELS.acceptanceCriteria}
        hint="One per line: - [ ] open, - [x] met"
        defaultValue={value('acceptanceCriteria')}
        error={state.errors.acceptanceCriteria}
        rows={6}
      />
      <div className="field-row">
        <SelectField formId={formId} name="role" label={LABELS.role} defaultValue={value('role')} groups={ROLE_GROUPS} error={state.errors.role} />
        <SelectField
          formId={formId}
          name="priority"
          label={LABELS.priority}
          defaultValue={value('priority')}
          options={PRIORITY_OPTIONS}
          error={state.errors.priority}
        />
        <SelectField
          formId={formId}
          name="status"
          label={LABELS.status}
          defaultValue={value('status')}
          options={STATUS_OPTIONS}
          error={state.errors.status}
        />
      </div>
      <div className="form-actions">
        <SubmitButton pendingText="Saving…">{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}
