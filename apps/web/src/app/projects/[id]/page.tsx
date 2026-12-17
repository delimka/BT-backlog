import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { api } from '../../../api/backlog-api';
import { ROLES_BY_DEPARTMENT, STATUS_LABELS, TASK_STATUSES, DEPARTMENT_LABELS, isRole, isTaskStatus, roleLabel, type Department } from '../../../api/vocabulary';
import { ConfirmSubmit } from '../../../backlog/ConfirmSubmit';
import { LoadError } from '../../../backlog/LoadError';
import { TaskList } from '../../../backlog/TaskList';
import { formatTime } from '../../../backlog/time';
import { ProjectForm } from '../../../forms/ProjectForm';
import { RunList } from '../../../runs/RunList';
import { listProjectRuns } from '../../../runs/runs-api';
import { cancelProjectAction, moveTaskAction, updateProjectAction } from '../../actions';

export const dynamic = 'force-dynamic';

interface ProjectPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export async function generateMetadata({ params }: ProjectPageProps): Promise<Metadata> {
  const project = await api.getProject((await params).id);
  return { title: project.ok ? project.data.name : 'Project' };
}

export default async function ProjectPage({ params, searchParams }: ProjectPageProps) {
  const { id } = await params;
  const query = await searchParams;
  // The filter lives in the URL, so it survives a reload and can be bookmarked.
  const status = isTaskStatus(single(query.status)) ? single(query.status) : undefined;
  const role = isRole(single(query.role)) ? single(query.role) : undefined;

  const project = await api.getProject(id);
  if (!project.ok) {
    if (project.status === 404) notFound();
    return (
      <>
        <h1>Project</h1>
        <LoadError what="the project" message={project.message} />
      </>
    );
  }
  const [tasks, runs] = await Promise.all([api.listTasks({ projectId: id, status, role }), listProjectRuns(id)]);
  const filtered = status !== undefined || role !== undefined;

  return (
    <>
      <p className="breadcrumb">
        <Link href="/">Projects</Link>
      </p>
      <h1>{project.data.name}</h1>
      {project.data.cancelledAt === null ? null : (
        <p className="notice">
          <strong>Cancelled</strong> on{' '}
          <time dateTime={project.data.cancelledAt}>{formatTime(project.data.cancelledAt)}</time>.
        </p>
      )}

      <section aria-labelledby="tasks-heading">
        <div className="section-header">
          <h2 id="tasks-heading">Tasks</h2>
          <Link href={`/projects/${id}/tasks/new`} className="button-primary">
            New task
          </Link>
        </div>

        <form method="get" className="filter" aria-label="Filter tasks">
          <div className="field">
            <label htmlFor="filter-status">Status</label>
            <select id="filter-status" name="status" defaultValue={status ?? ''}>
              <option value="">All statuses</option>
              {TASK_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {STATUS_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="filter-role">Role</label>
            <select id="filter-role" name="role" defaultValue={role ?? ''}>
              <option value="">All roles</option>
              {(Object.keys(ROLES_BY_DEPARTMENT) as Department[]).map((department) => (
                <optgroup key={department} label={DEPARTMENT_LABELS[department]}>
                  {ROLES_BY_DEPARTMENT[department].map((value) => (
                    <option key={value} value={value}>
                      {roleLabel(value)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <button type="submit" className="button-quiet">
            Apply filter
          </button>
          {filtered ? <Link href={`/projects/${id}`}>Show all tasks</Link> : null}
        </form>

        {!tasks.ok ? (
          <LoadError what="the tasks" message={tasks.message} />
        ) : tasks.data.length === 0 ? (
          <p className="empty">
            {filtered
              ? 'No tasks match this filter. Change the filter or show all tasks.'
              : 'No tasks in this project yet. Add one with New task.'}
          </p>
        ) : (
          <>
            {filtered ? <p className="hint">With a filter on, a task moves past the next task shown.</p> : null}
            <TaskList tasks={tasks.data} moveTask={moveTaskAction} />
          </>
        )}
      </section>

      <section aria-labelledby="project-runs-heading">
        <h2 id="project-runs-heading">Runs</h2>
        {!runs.ok ? <LoadError what="the runs" message={runs.message} />
          : runs.data.length === 0 ? <p className="empty">No runs in this project yet. Runs started here or from the command line in its repository appear here.</p>
          : <RunList runs={runs.data} showTask />}
      </section>

      <section aria-labelledby="project-settings-heading">
        <h2 id="project-settings-heading">Project settings</h2>
        <ProjectForm
          action={updateProjectAction.bind(null, id)}
          formId="edit-project"
          initial={{ name: project.data.name, repositoryPath: project.data.repositoryPath, workspacePath: project.data.workspacePath ?? '' }}
          submitLabel="Save project"
        />
        {project.data.cancelledAt === null ? (
          <form action={cancelProjectAction.bind(null, id)} className="danger-zone">
            <ConfirmSubmit
              label="Cancel project"
              question="Cancel this project? Its tasks stay as they are."
              confirmLabel="Yes, cancel project"
            />
          </form>
        ) : null}
      </section>
    </>
  );
}
