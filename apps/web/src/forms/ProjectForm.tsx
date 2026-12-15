'use client';

import { useActionState } from 'react';
import { FormMessages, SubmitButton, TextField } from './fields';
import { INITIAL_FORM_STATE, type FormAction } from './form-state';

const LABELS = { name: 'Name', repositoryPath: 'Repository path' };

export interface ProjectFormProps {
  action: FormAction;
  formId: string;
  initial?: { name: string; repositoryPath: string };
  submitLabel: string;
}

/** Create or edit a project. Errors from the API (empty name, duplicate name) appear next to the field. */
export function ProjectForm({ action, formId, initial, submitLabel }: ProjectFormProps) {
  const [state, formAction] = useActionState(action, INITIAL_FORM_STATE);
  const value = (field: keyof typeof LABELS) => state.values[field] ?? initial?.[field] ?? '';
  return (
    <form action={formAction} noValidate className="form">
      <FormMessages state={state} formId={formId} labels={LABELS} />
      <TextField formId={formId} name="name" label={LABELS.name} defaultValue={value('name')} error={state.errors.name} required />
      <TextField
        formId={formId}
        name="repositoryPath"
        label={LABELS.repositoryPath}
        hint="For example C:/dev/my-app"
        defaultValue={value('repositoryPath')}
        error={state.errors.repositoryPath}
        required
      />
      <div className="form-actions">
        <SubmitButton pendingText="Saving…">{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}
