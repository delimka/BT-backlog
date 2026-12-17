export type Provider = 'claude' | 'codex';

export interface Run {
  id: string;
  /** Null for a run started outside the app whose task file is not imported. */
  taskId: string | null;
  projectId: string | null;
  /** `external`: started outside the app (command line); the app only reads its run folder. */
  origin: 'app' | 'external';
  /** The run folder's name, for runs started outside the app. */
  externalRunId: string | null;
  /** Providers in the order the runtime tries them; empty for runs recorded before task 011. */
  providerOrder: string[];
  permissionProfile: string;
  /** The usage threshold the run used, in percent; null for runs started outside the app and the runtime's default. */
  quotaThreshold: number | null;
  /** Who set it: the app's setting, the agent profile, or the runtime's default; null for external and older runs. */
  quotaThresholdSource: 'app' | 'profile' | 'runtime' | null;
  permissions: Record<string, unknown> | null;
  lastEventAt: string | null;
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
  /** The local model's summary of the run, the model that wrote it and when; null before one is asked for. */
  summary: string | null;
  summaryModel: string | null;
  summaryAt: string | null;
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
