'use client';

import { useActionState } from 'react';
import { saveHandoffAction } from '../app/actions';
import { FormMessages, SubmitButton, TextArea } from '../forms/fields';
import { INITIAL_FORM_STATE } from '../forms/form-state';
import type { HandoffDraft, HelperJob } from './helper-api';

const FIELDS: readonly [keyof HandoffDraft, string][] = [
  ['done', 'Done'],
  ['inProgress', 'In progress'],
  ['nextSteps', 'Next steps'],
  ['howToVerify', 'How to verify'],
  ['openQuestions', 'Open questions and blockers'],
];

const LABELS = Object.fromEntries(FIELDS);

/** The local model's handoff draft in the handoff form. Nothing is saved until the owner saves the form. */
export function HandoffDraftForm({ taskId, job }: { taskId: string; job: HelperJob & { draft: HandoffDraft } }) {
  const [state, formAction] = useActionState(saveHandoffAction.bind(null, taskId), INITIAL_FORM_STATE);
  const formId = `handoff-draft-${job.id}`;
  return (
    <form action={formAction} noValidate className="form helper-draft" aria-labelledby={`${formId}-title`}>
      <h3 id={`${formId}-title`}>Handoff draft</h3>
      <p className="notice">
        Written by the local model {job.model} from run {job.runId}. It may be wrong or leave things out: check and edit it
        before you save. Saving replaces the current handoff, which stays in the history.
      </p>
      <FormMessages state={state} formId={formId} labels={LABELS} />
      {FIELDS.map(([field, label]) => (
        <TextArea key={field} formId={formId} name={field} label={label} rows={3}
          defaultValue={state.values[field] ?? job.draft[field]} error={state.errors[field]} />
      ))}
      <div className="form-actions">
        <SubmitButton pendingText="Saving…">Save handoff</SubmitButton>
      </div>
    </form>
  );
}
