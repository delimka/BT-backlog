'use client';

import { useState } from 'react';

/**
 * A destructive submit button that asks once in place before it submits: the first press shows the question and
 * a confirm and a keep button; no dialog.
 */
export function ConfirmSubmit({ label, question, confirmLabel }: { label: string; question: string; confirmLabel: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="button-danger" onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className="confirm" role="group" aria-label={question}>
      <span>{question}</span>
      <button type="submit" className="button-danger">
        {confirmLabel}
      </button>
      <button type="button" className="button-quiet" onClick={() => setAsking(false)}>
        Keep it
      </button>
    </span>
  );
}
