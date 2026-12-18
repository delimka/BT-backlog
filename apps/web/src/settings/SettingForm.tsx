'use client';

import { useActionState, useCallback, useEffect, useRef, useState } from 'react';
import { formatTime } from '../backlog/time';
import { FormMessages, SelectField, SubmitButton, TextField } from '../forms/fields';
import { INITIAL_FORM_STATE, type FormAction } from '../forms/form-state';
import type { ApiSetting } from './settings-api';
import { fallbackText, shownValue, sourceText } from './setting-text';
import { useSettingReport } from './SettingsTabs';

function hint(setting: ApiSetting): string {
  const range = setting.min !== null && setting.max !== null ? ` Allowed: ${setting.min} to ${setting.max}${setting.unit === '' ? '' : ` ${setting.unit}`}.` : '';
  const empty = setting.kind === 'absolutePath' || setting.kind === 'optionalInteger' ? ' Leave empty for none.' : '';
  const shownDefault = setting.default === null ? 'not set' : shownValue({ value: setting.default, unit: setting.unit });
  return `Default: ${shownDefault}.${range}${empty} In the file: ${setting.place}.`;
}

/** A switch is chosen from On and Off; the API reads the text "true" or "false". */
const ON_OFF = [{ value: 'true', label: 'On' }, { value: 'false', label: 'Off' }] as const;

/** One run-time setting: its value, where it comes from, the last change, and save or reset. */
export function SettingForm({ setting, action }: { setting: ApiSetting; action: FormAction }) {
  const [state, formAction] = useActionState(action, INITIAL_FORM_STATE);
  const formId = `setting-${setting.key}`;
  const saved = setting.value === null ? '' : String(setting.value);
  const value = state.values.value ?? saved;
  // Unsaved: the field differs from the value in effect. Checked on input and after every save or page refresh.
  const form = useRef<HTMLFormElement>(null);
  const [dirty, setDirty] = useState(false);
  const check = useCallback(() => {
    const field = form.current?.elements.namedItem('value');
    const typed = field instanceof HTMLInputElement || field instanceof HTMLSelectElement ? field.value.trim() : saved;
    setDirty(typed !== saved);
  }, [saved]);
  useEffect(check, [check, state]);
  useSettingReport(setting.key, setting.label, dirty, state.status === 'error' && state.errors.value !== undefined);
  return (
    <form ref={form} action={formAction} noValidate className="form setting" onInput={check} onChange={check}
      // React resets the form after a save; the reset event comes before the fields change, so check after it.
      onReset={() => { setTimeout(check); }}>
      <FormMessages state={state} formId={formId} labels={{ value: setting.label }} />
      {setting.kind === 'boolean' ? (
        <SelectField key={String(setting.value)} formId={formId} name="value" label={setting.label} hint={hint(setting)} defaultValue={value}
          options={ON_OFF} error={state.errors.value} />
      ) : (
        <TextField key={String(setting.value)} formId={formId} name="value" label={setting.unit === '' ? setting.label : `${setting.label} (${setting.unit})`}
          hint={hint(setting)} defaultValue={value} error={state.errors.value} />
      )}
      <p className="setting-meta">
        Now: {shownValue(setting)}, {sourceText(setting)}.{' '}
        {setting.fallback !== null && setting.value === null ? <>{fallbackText(setting.fallback)}{' '}</> : null}
        {setting.changedAt === null ? 'Not changed on this page.' : (
          <>Last changed by {setting.changedBy} on <time dateTime={setting.changedAt}>{formatTime(setting.changedAt)}</time>.</>
        )}
      </p>
      <div className="form-actions">
        <SubmitButton pendingText="Saving…" nameSuffix={setting.label}>Save</SubmitButton>
        {setting.source === 'file' ? (
          <button type="submit" name="useDefault" value="1" className="button-quiet" aria-label={`Use default: ${setting.label}`}>
            Use default
          </button>
        ) : null}
      </div>
    </form>
  );
}
