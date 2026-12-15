export type Provider = 'claude' | 'codex';

export interface Run {
  id: string;
  taskId: string;
  startProvider: Provider;
  provider: Provider;
  status: 'running' | 'succeeded' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  finalMessage: string | null;
  commits: string[];
  failureReason: string | null;
  /** Problems with the task file the agent wrote: a handoff not stored, a status ignored. */
  warnings: string[];
}

export interface RunEvent {
  runId: string;
  sequence: number;
  schemaVersion: string;
  type: string;
  payload: Record<string, unknown>;
  eventTime: string;
  readable: boolean;
}
