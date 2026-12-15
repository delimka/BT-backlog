import type { ColumnType, Generated, Insertable, Selectable, Updateable } from 'kysely';
import type { ApprovalDecision, Department, Provider, Role, RunStatus, TaskPriority, TaskStatus } from './vocabulary';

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

export interface RunsTable {
  id: Id;
  taskId: ColumnType<string, string, never>;
  startProvider: ColumnType<Provider, Provider, never>;
  /** The provider working now; differs from startProvider after a switch. */
  provider: Provider;
  permissionProfile: ColumnType<string, string, never>;
  status: Generated<RunStatus>;
  startedAt: CreatedAt;
  finishedAt: Date | null;
  finalMessage: string | null;
  commits: Generated<string[]>;
}

export interface RunEventsTable {
  runId: ColumnType<string, string, never>;
  sequence: ColumnType<number, number, never>;
  schemaVersion: ColumnType<string, string, never>;
  type: ColumnType<string, string, never>;
  /** The event as the runtime wrote it; its fields are defined by the runtime's JSONL schema, not here. */
  payload: ColumnType<unknown, string, never>;
  eventTime: ColumnType<Date, Date, never>;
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

export interface Database {
  projects: ProjectsTable;
  roles: RolesTable;
  tasks: TasksTable;
  handoffs: HandoffsTable;
  runs: RunsTable;
  runEvents: RunEventsTable;
  approvals: ApprovalsTable;
}

export type Project = Selectable<ProjectsTable>;
export type Task = Selectable<TasksTable>;
export type NewTask = Insertable<TasksTable>;
export type TaskUpdate = Updateable<TasksTable>;
export type Handoff = Selectable<HandoffsTable>;
export type Run = Selectable<RunsTable>;
export type RunEvent = Selectable<RunEventsTable>;
export type Approval = Selectable<ApprovalsTable>;
