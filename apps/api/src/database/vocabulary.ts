/**
 * Fixed value lists the database enforces (migration 0001). The migration holds its own literal copy, so a
 * change here needs a new migration; `test/database/constraints.test.ts` checks that both agree.
 */

export const TASK_STATUSES = [
  'todo',
  'in_progress',
  'review',
  'waiting_for_approval',
  'waiting_for_quota',
  'done',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Departments and their roles: the folders and role files in the studio's `.claude/agents/` (2026-12-14). */
export const ROLES_BY_DEPARTMENT = {
  management: ['cto'],
  'product-engineering': ['designer', 'developer', 'ops', 'product-manager', 'qa-engineer'],
  'sales-marketing': ['marketing', 'researcher', 'sales'],
  'documents-legal': ['documents', 'legal'],
  finance: ['finance'],
} as const satisfies Record<string, readonly string[]>;
export type Department = keyof typeof ROLES_BY_DEPARTMENT;
export type Role = (typeof ROLES_BY_DEPARTMENT)[Department][number];
export const DEPARTMENTS = Object.keys(ROLES_BY_DEPARTMENT) as Department[];

export const TASK_PRIORITIES = ['high', 'medium', 'low'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const PROVIDERS = ['claude', 'codex'] as const;
export type Provider = (typeof PROVIDERS)[number];

export const RUN_STATUSES = ['running', 'succeeded', 'failed', 'cancelled'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Who set the usage threshold of an app run (migration 0008): the app's setting, the agent profile, or the runtime. */
export const QUOTA_THRESHOLD_SOURCES = ['app', 'profile', 'runtime'] as const;
export type QuotaThresholdSource = (typeof QUOTA_THRESHOLD_SOURCES)[number];

export const APPROVAL_DECISIONS = ['approved', 'rejected'] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export function isDepartment(value: string): value is Department {
  return Object.hasOwn(ROLES_BY_DEPARTMENT, value);
}

/** The same rule as the database's (department, role) foreign key, for validating input before it reaches SQL. */
export function isRoleInDepartment(department: string, role: string): boolean {
  return isDepartment(department) && (ROLES_BY_DEPARTMENT[department] as readonly string[]).includes(role);
}
