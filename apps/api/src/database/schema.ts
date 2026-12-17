import type { ColumnType, Generated, Insertable, Selectable, Updateable } from 'kysely';
import type { ApprovalDecision, Department, Provider, QuotaThresholdSource, Role, RunStatus, TaskPriority, TaskStatus } from './vocabulary';

/**
 * Table types for Kysely, in camelCase: the client uses CamelCasePlugin, the SQL in migrations uses snake_case.
 * `bigint` ids are read as strings by `pg` (they can exceed Number.MAX_SAFE_INTEGER).
 */

type Id = ColumnType<string, never, never>;
type CreatedAt = ColumnType<Date, Date | undefined, never>;
/** Set by a database trigger on every update (migration 0002), so callers never write a host time. */
type UpdatedAt = ColumnType<Date, never, never>;
/** Handoffs are saved by an upsert that sets the time with `now()` itself (no trigger on that table). */
type HandoffUpdatedAt = ColumnType<Date, Date | undefined, Date>;

export interface ProjectsTable {
  id: Id;
  name: string;
  repositoryPath: string;
  /**
   * The folder the agent runtime runs in (its `--workspace`, holding the runs folder and the shared handoff);
   * null uses the repository path. Imported products live below the studio root, which is their workspace.
   */
  workspacePath: string | null;
  /** Null while the project is active. Set only with `now()`. */
  cancelledAt: ColumnType<Date | null, never, Date | null>;
  createdAt: CreatedAt;
  updatedAt: UpdatedAt;
}

export interface RolesTable {
  department: Department;
  name: Role;
}

export interface TasksTable {
  id: Id;
  projectId: ColumnType<string, string, never>;
  title: string;
  description: Generated<string>;
  acceptanceCriteria: Generated<string>;
  department: Department;
  role: Role;
  priority: Generated<TaskPriority>;
  status: Generated<TaskStatus>;
  position: number;
  /** Path of the markdown file the task was imported from; null for tasks created in the app. */
  sourceFile: string | null;
  /** When the status last changed; set by a database trigger (migration 0002). */
  statusChangedAt: ColumnType<Date, never, never>;
  createdAt: CreatedAt;
  updatedAt: UpdatedAt;
}

export interface HandoffsTable {
  taskId: ColumnType<string, string, never>;
  done: Generated<string>;
  inProgress: Generated<string>;
  nextSteps: Generated<string>;
  howToVerify: Generated<string>;
  openQuestions: Generated<string>;
  updatedAt: HandoffUpdatedAt;
  updatedBy: string;
}

/** Earlier versions of a task's handoff, written when a save replaces the current one (migration 0005). */
export interface HandoffHistoryTable {
  id: Id;
  taskId: ColumnType<string, string, never>;
  done: string;
  inProgress: string;
  nextSteps: string;
  howToVerify: string;
  openQuestions: string;
  updatedAt: ColumnType<Date, Date, never>;
  updatedBy: string;
  replacedAt: ColumnType<Date, Date | undefined, never>;
}

export interface RunsTable {
  id: Id;
  taskId: ColumnType<string | null, string | null, never>;
  projectId: string | null;
  origin: Generated<'app' | 'external'>;
  externalRunId: string | null;
  directoryKey: string | null;
  providerOrder: Generated<string[]>;
  permissions: ColumnType<Record<string, unknown> | null, string | null | undefined, never>;
  lastEventAt: Date | null;
  lastActivityAt: Date | null;
  startProvider: ColumnType<Provider, Provider, never>;
  /** The provider working now; differs from startProvider after a switch. */
  provider: Provider;
  permissionProfile: ColumnType<string, string, never>;
  status: Generated<RunStatus>;
  startedAt: CreatedAt;
  finishedAt: Date | null;
  finalMessage: string | null;
  commits: Generated<string[]>;
  /** The runtime's run folder, its events.jsonl, the runtime's own output and the task file it runs. */
  runDirectory: string | null;
  eventsFile: string | null;
  logFile: string | null;
  taskFile: string | null;
  pid: number | null;
  /** Bytes and lines of the events file already stored; a restarted worker continues from here. */
  eventsOffset: ColumnType<string, string | undefined, string>;
  eventsRead: Generated<number>;
  exitCode: number | null;
  failureReason: string | null;
  /** SHA-256 of the task file as last written or read, so the worker reads only changed files (migration 0005). */
  taskFileDigest: string | null;
  /** Problems with the task file the agent wrote: a handoff not stored, a status ignored. */
  warnings: Generated<string[]>;
  /** The usage threshold the run used, in percent; null for external runs, older runs and the runtime's default. */
  quotaThreshold: ColumnType<number | null, number | null | undefined, never>;
  /** Who set it (migration 0008); null for external runs and runs from before. */
  quotaThresholdSource: ColumnType<QuotaThresholdSource | null, QuotaThresholdSource | null | undefined, never>;
  /** An external run ended without a final event; the worker reopens it if its events file grows again. */
  endedWithoutFinalEvent: Generated<boolean>;
  /** The local model's summary of the run (migration 0009), the model that wrote it and when; all null before one. */
  summary: ColumnType<string | null, never, string | null>;
  summaryModel: ColumnType<string | null, never, string | null>;
  summaryAt: ColumnType<Date | null, never, Date | null>;
}

export interface RunEventsTable {
  runId: ColumnType<string, string, never>;
  sequence: ColumnType<number, number, never>;
  schemaVersion: ColumnType<string, string, never>;
  type: ColumnType<string, string, never>;
  /** The event as the runtime wrote it; its fields are defined by the runtime's JSONL schema, not here. */
  payload: ColumnType<unknown, string, never>;
  eventTime: ColumnType<Date, Date, never>;
  /** False when the line was not JSON or had an unknown schema version; the payload then holds it raw. */
  readable: ColumnType<boolean, boolean | undefined, never>;
}

export interface ApprovalsTable {
  id: Id;
  taskId: ColumnType<string, string, never>;
  request: string;
  evidence: Generated<string>;
  decision: ApprovalDecision | null;
  comment: string | null;
  decidedAt: Date | null;
  /** The task status an approval moves the task to (migration 0003). */
  statusOnApprove: Generated<TaskStatus>;
  /** The status the task got when the request was decided; null while pending. */
  statusAfterDecision: TaskStatus | null;
  /** Who decided; "owner" in the single-user app. Null while pending. */
  decidedBy: string | null;
  createdAt: CreatedAt;
}

/**
 * Every change made to a setting on the settings page: old and new value in the configuration file (null: not set,
 * the default applies), who and when. The values themselves live in the file (migration 0008).
 */
export interface SettingChangesTable {
  id: Id;
  key: string;
  oldValue: ColumnType<unknown, string | null, never>;
  newValue: ColumnType<unknown, string | null, never>;
  changedAt: CreatedAt;
  changedBy: string;
}

export interface Database {
  settingChanges: SettingChangesTable;
  projects: ProjectsTable;
  roles: RolesTable;
  tasks: TasksTable;
  handoffs: HandoffsTable;
  handoffHistory: HandoffHistoryTable;
  runs: RunsTable;
  runEvents: RunEventsTable;
  approvals: ApprovalsTable;
}

export type Project = Selectable<ProjectsTable>;
export type Task = Selectable<TasksTable>;
export type NewTask = Insertable<TasksTable>;
export type TaskUpdate = Updateable<TasksTable>;
export type Handoff = Selectable<HandoffsTable>;
export type HandoffVersion = Selectable<HandoffHistoryTable>;
export type Run = Selectable<RunsTable>;
export type RunEvent = Selectable<RunEventsTable>;
export type Approval = Selectable<ApprovalsTable>;
