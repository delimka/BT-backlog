import { optionalNonEmptyText, readFields, requiredText } from '../common/input';
import type { NewProject, ProjectChanges } from './projects.repository';

const FIELDS = ['name', 'repositoryPath'] as const;
const READ_ONLY = {
  id: 'is assigned by the server',
  cancelledAt: 'is set by POST /projects/:id/cancel',
  createdAt: 'is set by the server',
  updatedAt: 'is set by the server',
};

export function parseNewProject(body: unknown): NewProject {
  const fields = readFields(body, 'body', FIELDS, READ_ONLY);
  return { name: requiredText(fields, 'name'), repositoryPath: requiredText(fields, 'repositoryPath') };
}

export function parseProjectChanges(body: unknown): ProjectChanges {
  const fields = readFields(body, 'body', FIELDS, READ_ONLY);
  const changes: ProjectChanges = {};
  const name = optionalNonEmptyText(fields, 'name');
  const repositoryPath = optionalNonEmptyText(fields, 'repositoryPath');
  if (name !== undefined) changes.name = name;
  if (repositoryPath !== undefined) changes.repositoryPath = repositoryPath;
  return changes;
}
