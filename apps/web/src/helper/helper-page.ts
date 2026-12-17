import { WebConfigError, webSettings } from '../config';
import { helperStatus, type HelperStatus } from './helper-api';

/** What a page passes to `HelperControl`: the helper's status (or why it could not be read) and the poll interval. */
export async function helperControlProps(): Promise<{ initial: HelperStatus | string; pollMs: number } | { error: string }> {
  let pollMs: number;
  try {
    pollMs = webSettings().helperPollMs;
  } catch (error) {
    if (error instanceof WebConfigError) return { error: error.message };
    throw error;
  }
  const status = await helperStatus();
  return { initial: status.ok ? status.data : status.message, pollMs };
}
