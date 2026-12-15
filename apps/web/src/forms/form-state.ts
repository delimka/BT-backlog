/** What a server action returns to its form. */
export interface FormState {
  status: 'idle' | 'error' | 'saved';
  /** Field name -> message from the API. */
  errors: Partial<Record<string, string>>;
  /** A message for the whole form: a failure not tied to one field, or a confirmation. */
  message?: string;
  /** The submitted values, so a failed submit keeps what was typed. */
  values: Partial<Record<string, string>>;
}

export const INITIAL_FORM_STATE: FormState = { status: 'idle', errors: {}, values: {} };

export type FormAction = (previous: FormState, formData: FormData) => Promise<FormState>;
