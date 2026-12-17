import { optionalNonEmptyText, optionalText, readFields, requiredText, type Fields } from '../common/input';
import type { NewProject, ProjectChanges } from './projects.repository';

const FIELDS = ['name', 'repositoryPath', 'workspacePath'] as const;
const READ_ONLY = {
  id: 'is assigned by the server',
  cancelledAt: 'is set by POST /projects/:id/cancel',
  createdAt: 'is set by the server',
  updatedAt: 'is set by the server',
};

/** The run workspace: absent leaves it, empty or null clears it (the repository path is used). */
function workspacePath(fields: Fields): string | null | undefined {
  if (fields['workspacePath'] === null) return null;
  const text = optionalText(fields, 'workspacePath');
  return text === '' ? null : text;
}

export function parseNewProject(body: unknown): NewProject {
  const fields = readFields(body, 'body', FIELDS, READ_ONLY);
  return { name: requiredText(fields, 'name'), repositoryPath: requiredText(fields, 'repositoryPath'), workspacePath: workspacePath(fields) ?? null };
}

export function parseProjectChanges(body: unknown): ProjectChanges {
  const fields = readFields(body, 'body', FIELDS, READ_ONLY);
  const changes: ProjectChanges = {};
  const name = optionalNonEmptyText(fields, 'name');
  const repositoryPath = optionalNonEmptyText(fields, 'repositoryPath');
  if (name !== undefined) changes.name = name;
  if (repositoryPath !== undefined) changes.repositoryPath = repositoryPath;
  const workspace = workspacePath(fields);
  if (workspace !== undefined) changes.workspacePath = workspace;
  return changes;
}
