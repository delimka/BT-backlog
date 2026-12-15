'use client';

import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { useFormStatus } from 'react-dom';
import type { FormState } from './form-state';

/**
 * Form controls with a label above the field and the API's error below it, tied together with
 * `aria-describedby` and `aria-invalid`, so a screen reader reads the error with the field.
 */

interface FieldProps {
  /** Form field name; also the key of its error in `FormState.errors`. */
  name: string;
  label: string;
  /** Prefix that keeps ids unique when one page has several forms. */
  formId: string;
  error: string | undefined;
  hint?: string;
  /** Marked "(required)" in the label text, not only by the API's error. */
  required?: boolean;
  /**
   * Context for a field repeated on one page (one decision form per request): appended to the accessible name
   * after the visible label, so each field's name is unique and still starts with what is on screen.
   */
  nameSuffix?: string;
}

function describedBy(formId: string, name: string, error: string | undefined, hint: string | undefined): string | undefined {
  const ids = [hint === undefined ? undefined : `${formId}-${name}-hint`, error === undefined ? undefined : `${formId}-${name}-error`];
  const joined = ids.filter((id) => id !== undefined).join(' ');
  return joined === '' ? undefined : joined;
}

function FieldShell({ name, label, formId, error, hint, required = false, nameSuffix, children }: FieldProps & { children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={`${formId}-${name}`}>
        {required ? `${label} (required)` : label}
        {nameSuffix === undefined ? null : <span className="visually-hidden">: {nameSuffix}</span>}
      </label>
      {hint === undefined ? null : (
        <p className="field-hint" id={`${formId}-${name}-hint`}>
          {hint}
        </p>
      )}
      {children}
      {error === undefined ? null : (
        <p className="field-error" id={`${formId}-${name}-error`}>
          <span aria-hidden="true">Error: </span>
          {error}
        </p>
      )}
    </div>
  );
}

export function TextField(props: FieldProps & { defaultValue: string; autoFocus?: boolean }) {
  const { name, formId, error, hint, defaultValue, required = false, autoFocus = false } = props;
  return (
    <FieldShell {...props}>
      <input
        id={`${formId}-${name}`}
        name={name}
        type="text"
        defaultValue={defaultValue}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(formId, name, error, hint)}
        aria-required={required || undefined}
        autoFocus={autoFocus}
      />
    </FieldShell>
  );
}

export function TextArea(props: FieldProps & { defaultValue: string; rows?: number }) {
  const { name, formId, error, hint, defaultValue, rows = 5, required = false } = props;
  return (
    <FieldShell {...props}>
      <textarea
        id={`${formId}-${name}`}
        name={name}
        rows={rows}
        defaultValue={defaultValue}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(formId, name, error, hint)}
        aria-required={required || undefined}
      />
    </FieldShell>
  );
}

export interface Option {
  value: string;
  label: string;
}

export interface OptionGroup {
  label: string;
  options: readonly Option[];
}

export function SelectField(
  props: FieldProps & { defaultValue: string; options?: readonly Option[]; groups?: readonly OptionGroup[] },
) {
  const { name, formId, error, hint, defaultValue, options = [], groups = [] } = props;
  return (
    <FieldShell {...props}>
      <select
        id={`${formId}-${name}`}
        name={name}
        defaultValue={defaultValue}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(formId, name, error, hint)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
        {groups.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </FieldShell>
  );
}

/**
 * Stays pending until the action and any navigation it starts have finished. `nameSuffix` makes a repeated
 * button's accessible name unique while it starts with the visible text.
 */
export function SubmitButton({ children, pendingText, nameSuffix }: { children: string; pendingText: string; nameSuffix?: string }) {
  const { pending } = useFormStatus();
  const text = pending ? pendingText : children;
  return (
    <button
      type="submit"
      className="button-primary"
      disabled={pending}
      aria-label={nameSuffix === undefined ? undefined : `${text}: ${nameSuffix}`}
    >
      {text}
    </button>
  );
}

/**
 * The form's outcome: an error summary listing each field error as a link to its field, or a confirmation.
 * After a failed submit the summary takes focus, so keyboard and screen reader users land on it.
 */
export function FormMessages({ state, formId, labels }: { state: FormState; formId: string; labels: Record<string, string> }) {
  const summary = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.status === 'error') summary.current?.focus();
  }, [state]);

  return (
    <>
      {/* The live region is always in the page, so a confirmation that appears in it is announced. */}
      <div aria-live="polite">{state.status === 'saved' ? <p className="form-confirmation">{state.message}</p> : null}</div>
      {state.status === 'error' ? <ErrorSummary state={state} formId={formId} labels={labels} summary={summary} /> : null}
    </>
  );
}

function ErrorSummary({
  state,
  formId,
  labels,
  summary,
}: {
  state: FormState;
  formId: string;
  labels: Record<string, string>;
  summary: RefObject<HTMLDivElement | null>;
}) {
  const fieldErrors = Object.entries(state.errors).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return (
    <div className="error-summary" ref={summary} tabIndex={-1} role="alert" aria-labelledby={`${formId}-error-title`}>
      <p id={`${formId}-error-title`} className="error-summary-title">
        {fieldErrors.length > 0 ? 'Fix the following and try again:' : 'Not saved.'}
      </p>
      {state.message === undefined ? null : <p>{state.message}</p>}
      {fieldErrors.length === 0 ? null : (
        <ul>
          {fieldErrors.map(([field, message]) => (
            <li key={field}>
              <a href={`#${formId}-${field}`}>
                {labels[field] ?? field}: {message}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
