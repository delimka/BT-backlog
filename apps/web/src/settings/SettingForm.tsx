'use client';

import { useActionState } from 'react';
import { formatTime } from '../backlog/time';
import { FormMessages, SubmitButton, TextField } from '../forms/fields';
import { INITIAL_FORM_STATE, type FormAction } from '../forms/form-state';
import type { ApiSetting } from './settings-api';
import { shownValue, sourceText } from './setting-text';

function hint(setting: ApiSetting): string {
  const range = setting.min !== null && setting.max !== null ? ` Allowed: ${setting.min} to ${setting.max}${setting.unit === '' ? '' : ` ${setting.unit}`}.` : '';
  const empty = setting.kind === 'absolutePath' ? ' Leave empty for none.' : '';
  const shownDefault = setting.default === null ? 'not set' : shownValue({ value: setting.default, unit: setting.unit });
  return `Default: ${shownDefault}.${range}${empty} Start value from ${setting.env} in .env.`;
}

/** One run-time setting: its value, where it comes from, the last change, and save or reset. */
export function SettingForm({ setting, action }: { setting: ApiSetting; action: FormAction }) {
  const [state, formAction] = useActionState(action, INITIAL_FORM_STATE);
  const formId = `setting-${setting.key}`;
  const value = state.values.value ?? (setting.value === null ? '' : String(setting.value));
  return (
    <form action={formAction} noValidate className="form setting">
      <FormMessages state={state} formId={formId} labels={{ value: setting.label }} />
      <TextField key={String(setting.value)} formId={formId} name="value" label={setting.unit === '' ? setting.label : `${setting.label} (${setting.unit})`}
        hint={hint(setting)} defaultValue={value} error={state.errors.value} />
      <p className="setting-meta">
        Now: {shownValue(setting)}, {sourceText(setting)}.{' '}
        {setting.changedAt === null ? 'Not changed in the app.' : (
          <>Last changed by {setting.changedBy} on <time dateTime={setting.changedAt}>{formatTime(setting.changedAt)}</time>.</>
        )}
      </p>
      <div className="form-actions">
        <SubmitButton pendingText="Saving…" nameSuffix={setting.label}>Save</SubmitButton>
        {setting.source === 'database' ? (
          <button type="submit" name="reset" value="1" className="button-quiet" aria-label={`Use start value: ${setting.label}`}>
            Use start value
          </button>
        ) : null}
      </div>
    </form>
  );
}
