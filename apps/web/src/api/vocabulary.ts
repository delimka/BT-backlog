/**
 * The value lists the API accepts, for the forms. A copy of `apps/api/src/database/vocabulary.ts`;
 * `test/vocabulary.test.ts` checks that both agree. Moves to a shared package once more code is shared.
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

export const STATUS_LABELS: Readonly<Record<TaskStatus, string>> = {
  todo: 'To do',
  in_progress: 'In progress',
  review: 'In review',
  waiting_for_approval: 'Waiting for approval',
  waiting_for_quota: 'Waiting for quota',
  done: 'Done',
  cancelled: 'Cancelled',
};

/** Statuses an approval decision can lead to (the API refuses `waiting_for_approval` there). */
export const STATUSES_AFTER_DECISION = TASK_STATUSES.filter((status) => status !== 'waiting_for_approval');

export const ROLES_BY_DEPARTMENT = {
  management: ['cto'],
  'product-engineering': ['designer', 'developer', 'ops', 'product-manager', 'qa-engineer'],
  'sales-marketing': ['marketing', 'researcher', 'sales'],
  'documents-legal': ['documents', 'legal'],
  finance: ['finance'],
} as const satisfies Record<string, readonly string[]>;
export type Department = keyof typeof ROLES_BY_DEPARTMENT;
export type Role = (typeof ROLES_BY_DEPARTMENT)[Department][number];

export const DEPARTMENT_LABELS: Readonly<Record<Department, string>> = {
  management: 'Management',
  'product-engineering': 'Product engineering',
  'sales-marketing': 'Sales and marketing',
  'documents-legal': 'Documents and legal',
  finance: 'Finance',
};

export const ROLES: readonly Role[] = Object.values(ROLES_BY_DEPARTMENT).flat();

export const TASK_PRIORITIES = ['high', 'medium', 'low'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const PRIORITY_LABELS: Readonly<Record<TaskPriority, string>> = { high: 'High', medium: 'Medium', low: 'Low' };

/** `qa-engineer` -> `QA engineer`, `product-manager` -> `Product manager`. */
export function roleLabel(role: string): string {
  const text = role
    .split('-')
    .map((word) => (word === 'qa' || word === 'cto' ? word.toUpperCase() : word))
    .join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && (TASK_STATUSES as readonly string[]).includes(value);
}

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}
