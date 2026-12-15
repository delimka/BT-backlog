import { describe, expect, it } from 'vitest';
import * as api from '../../api/src/database/vocabulary';
import * as web from '../src/api/vocabulary';

// The web app keeps a copy of the API's value lists for its forms; they must not drift apart.
describe('web vocabulary', () => {
  it('matches the API', () => {
    expect(web.TASK_STATUSES).toEqual(api.TASK_STATUSES);
    expect(web.ROLES_BY_DEPARTMENT).toEqual(api.ROLES_BY_DEPARTMENT);
    expect(web.TASK_PRIORITIES).toEqual(api.TASK_PRIORITIES);
  });

  it('has a label for every status and department', () => {
    expect(Object.keys(web.STATUS_LABELS).sort()).toEqual([...web.TASK_STATUSES].sort());
    expect(Object.keys(web.DEPARTMENT_LABELS).sort()).toEqual(Object.keys(web.ROLES_BY_DEPARTMENT).sort());
  });

  it.each([
    ['qa-engineer', 'QA engineer'],
    ['cto', 'CTO'],
    ['product-manager', 'Product manager'],
  ])('labels role %s as %s', (role, label) => {
    expect(web.roleLabel(role)).toBe(label);
  });
});
