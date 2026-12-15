import {
  optionalId,
  optionalNonEmptyText,
  optionalOneOf,
  optionalText,
  readFields,
  requiredId,
  requiredNonNegativeInteger,
  requiredOneOf,
  requiredText,
} from '../common/input';
import {
  DEPARTMENTS,
  ROLES_BY_DEPARTMENT,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type Department,
  type Role,
} from '../database/vocabulary';
import type { NewTaskInput, TaskChanges, TaskFilter } from './tasks.repository';

/** Every role, in department order. A role belongs to exactly one department. */
export const ROLES: readonly Role[] = DEPARTMENTS.flatMap<Role>((department) => [...ROLES_BY_DEPARTMENT[department]]);

export function departmentOf(role: Role): Department {
  const department = DEPARTMENTS.find((name) => (ROLES_BY_DEPARTMENT[name] as readonly string[]).includes(role));
  if (department === undefined) throw new Error(`Role ${role} has no department`);
  return department;
}

const EDITABLE = ['title', 'description', 'acceptanceCriteria', 'role', 'priority', 'status'] as const;
const READ_ONLY = {
  id: 'is assigned by the server',
  department: 'is set from role',
  position: 'is changed by POST /tasks/:id/move',
  sourceFile: 'is set only by the markdown import',
  statusChangedAt: 'is set by the server',
  createdAt: 'is set by the server',
  updatedAt: 'is set by the server',
};

export function parseNewTask(body: unknown): NewTaskInput {
  const fields = readFields(body, 'body', ['projectId', ...EDITABLE], READ_ONLY);
  const role = requiredOneOf(fields, 'role', ROLES);
  const task: NewTaskInput = {
    projectId: requiredId(fields, 'projectId'),
    title: requiredText(fields, 'title'),
    department: departmentOf(role),
    role,
  };
  const description = optionalText(fields, 'description');
  const acceptanceCriteria = optionalText(fields, 'acceptanceCriteria');
  const priority = optionalOneOf(fields, 'priority', TASK_PRIORITIES);
  const status = optionalOneOf(fields, 'status', TASK_STATUSES);
  if (description !== undefined) task.description = description;
  if (acceptanceCriteria !== undefined) task.acceptanceCriteria = acceptanceCriteria;
  if (priority !== undefined) task.priority = priority;
  if (status !== undefined) task.status = status;
  return task;
}

export function parseTaskChanges(body: unknown): TaskChanges {
  const fields = readFields(body, 'body', EDITABLE, {
    ...READ_ONLY,
    projectId: 'cannot be changed: a task stays in its project',
  });
  const changes: TaskChanges = {};
  const title = optionalNonEmptyText(fields, 'title');
  const description = optionalText(fields, 'description');
  const acceptanceCriteria = optionalText(fields, 'acceptanceCriteria');
  const role = optionalOneOf(fields, 'role', ROLES);
  const priority = optionalOneOf(fields, 'priority', TASK_PRIORITIES);
  const status = optionalOneOf(fields, 'status', TASK_STATUSES);
  if (title !== undefined) changes.title = title;
  if (description !== undefined) changes.description = description;
  if (acceptanceCriteria !== undefined) changes.acceptanceCriteria = acceptanceCriteria;
  if (role !== undefined) {
    changes.role = role;
    changes.department = departmentOf(role);
  }
  if (priority !== undefined) changes.priority = priority;
  if (status !== undefined) changes.status = status;
  return changes;
}

/** Query parameters of GET /tasks; each one is optional and they combine. */
export function parseTaskFilter(query: unknown): TaskFilter {
  const fields = readFields(query, 'query', ['projectId', 'status', 'role']);
  const filter: TaskFilter = {};
  const projectId = optionalId(fields, 'projectId');
  const status = optionalOneOf(fields, 'status', TASK_STATUSES);
  const role = optionalOneOf(fields, 'role', ROLES);
  if (projectId !== undefined) filter.projectId = projectId;
  if (status !== undefined) filter.status = status;
  if (role !== undefined) filter.role = role;
  return filter;
}

export function parseMove(body: unknown): number {
  return requiredNonNegativeInteger(readFields(body, 'body', ['position']), 'position');
}
