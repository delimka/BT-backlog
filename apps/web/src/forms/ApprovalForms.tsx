'use client';

import { useActionState, useState } from 'react';
import { STATUS_LABELS, STATUSES_AFTER_DECISION } from '../api/vocabulary';
import { FormMessages, SelectField, SubmitButton, TextArea } from './fields';
import { INITIAL_FORM_STATE, type FormAction } from './form-state';

const STATUS_OPTIONS = STATUSES_AFTER_DECISION.map((status) => ({ value: status, label: STATUS_LABELS[status] }));

const REQUEST_LABELS = { request: 'Request', evidence: 'Evidence', statusOnApprove: 'Status after approval' };

/** Attach an approval request to a task; the API then sets the task to "Waiting for approval". */
export function ApprovalRequestForm({ action, formId }: { action: FormAction; formId: string }) {
  const [state, formAction] = useActionState(action, INITIAL_FORM_STATE);
  // After a successful request the fields start empty again (values is {}).
  const value = (field: keyof typeof REQUEST_LABELS, fallback: string) => state.values[field] ?? fallback;
  return (
    <form action={formAction} noValidate className="form">
      <FormMessages state={state} formId={formId} labels={REQUEST_LABELS} />
      <TextArea
        formId={formId}
        name="request"
        label={REQUEST_LABELS.request}
        defaultValue={value('request', '')}
        error={state.errors.request}
        rows={3}
        required
      />
      <TextArea
        formId={formId}
        name="evidence"
        label={REQUEST_LABELS.evidence}
        hint="Links, file paths or commit hashes, one per line"
        defaultValue={value('evidence', '')}
        error={state.errors.evidence}
        rows={4}
      />
      <SelectField
        formId={formId}
        name="statusOnApprove"
        label={REQUEST_LABELS.statusOnApprove}
        defaultValue={value('statusOnApprove', 'todo')}
        options={STATUS_OPTIONS}
        error={state.errors.statusOnApprove}
      />
      <div className="form-actions">
        <SubmitButton pendingText="Requesting…">Request approval</SubmitButton>
      </div>
    </form>
  );
}

const DECISION_LABELS = { decision: 'Decision', comment: 'Comment', status: 'Status after rejection' };

/**
 * Approve or reject a pending request. A comment is required for both; a rejection can pick the task's status.
 * `subject` (the task title) completes each control's accessible name, because the approvals page repeats this
 * form once per request.
 */
export function DecisionForm({
  action,
  formId,
  statusOnApprove,
  subject,
}: {
  action: FormAction;
  formId: string;
  statusOnApprove: keyof typeof STATUS_LABELS;
  subject?: string;
}) {
  const suffix = subject === undefined ? null : <span className="visually-hidden">: {subject}</span>;
  const [state, formAction] = useActionState(action, INITIAL_FORM_STATE);
  const [decision, setDecision] = useState(state.values.decision ?? '');
  const decisionError = state.errors.decision;

  if (state.status === 'saved') {
    return (
      <p className="form-confirmation" role="status">
        {state.message}
      </p>
    );
  }

  return (
    <form action={formAction} noValidate className="form">
      <FormMessages state={state} formId={formId} labels={DECISION_LABELS} />
      <fieldset
        className="field"
        aria-invalid={decisionError === undefined ? undefined : true}
        aria-describedby={decisionError === undefined ? undefined : `${formId}-decision-error`}
      >
        <legend>{DECISION_LABELS.decision}</legend>
        <div className="radio-row">
          <label>
            <input
              type="radio"
              name="decision"
              value="approved"
              id={`${formId}-decision`}
              checked={decision === 'approved'}
              onChange={() => setDecision('approved')}
            />
            Approve (task goes to {STATUS_LABELS[statusOnApprove]})
            {suffix}
          </label>
          <label>
            <input
              type="radio"
              name="decision"
              value="rejected"
              checked={decision === 'rejected'}
              onChange={() => setDecision('rejected')}
            />
            Reject
            {suffix}
          </label>
        </div>
        {decisionError === undefined ? null : (
          <p className="field-error" id={`${formId}-decision-error`}>
            <span aria-hidden="true">Error: </span>
            {decisionError}
          </p>
        )}
      </fieldset>
      <TextArea
        formId={formId}
        name="comment"
        label={DECISION_LABELS.comment}
        defaultValue={state.values.comment ?? ''}
        error={state.errors.comment}
        rows={3}
        required
        {...(subject === undefined ? {} : { nameSuffix: subject })}
      />
      {decision === 'rejected' ? (
        <SelectField
          formId={formId}
          name="status"
          label={DECISION_LABELS.status}
          defaultValue={state.values.status ?? 'todo'}
          options={STATUS_OPTIONS}
          error={state.errors.status}
          {...(subject === undefined ? {} : { nameSuffix: subject })}
        />
      ) : null}
      <div className="form-actions">
        <SubmitButton pendingText="Recording…" {...(subject === undefined ? {} : { nameSuffix: subject })}>
          Record decision
        </SubmitButton>
      </div>
    </form>
  );
}
