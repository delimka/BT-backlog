import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { api } from '../../../../../api/backlog-api';
import { LoadError } from '../../../../../backlog/LoadError';
import { NEW_TASK_VALUES, TaskForm } from '../../../../../forms/TaskForm';
import { createTaskAction } from '../../../../actions';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'New task' };

export default async function NewTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = await api.getProject(id);
  if (!project.ok) {
    if (project.status === 404) notFound();
    return (
      <>
        <h1>New task</h1>
        <LoadError what="the project" message={project.message} />
      </>
    );
  }
  return (
    <>
      <p className="breadcrumb">
        <Link href="/">Projects</Link> / <Link href={`/projects/${id}`}>{project.data.name}</Link>
      </p>
      <h1>New task in {project.data.name}</h1>
      <TaskForm
        action={createTaskAction.bind(null, id)}
        formId="new-task"
        initial={NEW_TASK_VALUES}
        submitLabel="Create task"
        autoFocus
      />
    </>
  );
}
