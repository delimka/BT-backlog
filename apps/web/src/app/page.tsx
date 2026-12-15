import Link from 'next/link';
import { api, type Project } from '../api/backlog-api';
import { LoadError } from '../backlog/LoadError';
import { ProjectForm } from '../forms/ProjectForm';
import { HealthStatus } from '../health/HealthStatus';
import { checkApiHealth } from '../health/api-health';
import { createProjectAction } from './actions';

// The status and the projects are read on every request; a cached page would show a stale state.
export const dynamic = 'force-dynamic';

function ProjectList({ projects }: { projects: readonly Project[] }) {
  if (projects.length === 0) {
    return <p className="empty">No projects yet. Create one below or import task files with pnpm import:tasks.</p>;
  }
  return (
    <ul className="project-list">
      {projects.map((project) => (
        <li key={project.id} className="project-row">
          <Link href={`/projects/${project.id}`} className="project-name">
            {project.name}
          </Link>
          {project.cancelledAt === null ? null : <span className="status-badge" data-status="cancelled">Cancelled</span>}
          <span className="muted">{project.repositoryPath}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function HomePage() {
  const [health, projects] = await Promise.all([checkApiHealth(process.env), api.listProjects()]);
  return (
    <>
      <h1>Backlog</h1>
      <HealthStatus health={health} />
      <section aria-labelledby="projects-heading">
        <h2 id="projects-heading">Projects</h2>
        {projects.ok ? <ProjectList projects={projects.data} /> : <LoadError what="the projects" message={projects.message} />}
      </section>
      <section aria-labelledby="new-project-heading">
        <h2 id="new-project-heading">New project</h2>
        <ProjectForm action={createProjectAction} formId="new-project" submitLabel="Create project" />
      </section>
    </>
  );
}
