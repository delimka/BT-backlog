'use client';

import { useActionState } from 'react';
import { FormMessages, SubmitButton } from './fields';
import { INITIAL_FORM_STATE, type FormAction } from './form-state';

export function RunForm({ action }: { action: FormAction }) {
  const [state, formAction] = useActionState(action, INITIAL_FORM_STATE);
  return (
    <form action={formAction} className="form">
      <FormMessages state={state} formId="start-run" labels={{ provider: 'Start provider' }} />
      <div className="field">
        <label htmlFor="start-provider">Start provider</label>
        <select id="start-provider" name="provider" defaultValue="claude" aria-describedby={state.errors.provider ? 'provider-error' : undefined}>
          <option value="claude">Claude</option><option value="codex">Codex</option>
        </select>
        {state.errors.provider ? <p id="provider-error" className="field-error">{state.errors.provider}</p> : null}
      </div>
      <div><SubmitButton pendingText="Starting run…">Start run</SubmitButton></div>
    </form>
  );
}
