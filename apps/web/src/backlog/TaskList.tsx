'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type DragEvent } from 'react';
import type { Task } from '../api/backlog-api';
import { PRIORITY_LABELS, roleLabel } from '../api/vocabulary';
import { StatusBadge } from './StatusBadge';
import { formatTime } from './time';

export type MoveTask = (taskId: string, position: number) => Promise<{ ok: true; tasks: Task[] } | { ok: false; message: string }>;

interface TaskListProps {
  /** The tasks shown, in position order; may be a filtered subset of the project's tasks. */
  tasks: readonly Task[];
  moveTask: MoveTask;
}

/**
 * The project's tasks in their stored order. Reorder by dragging a row, or with the Move up and Move down buttons
 * (keyboard). When the list is filtered, a task moves past the neighbouring visible task. Every move is saved
 * through the API, so the order is the same after a reload.
 */
export function TaskList({ tasks, moveTask }: TaskListProps) {
  const router = useRouter();
  const [order, setOrder] = useState<readonly Task[]>(tasks);
  const [announcement, setAnnouncement] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [dragged, setDragged] = useState<string | undefined>(undefined);
  const [dropTarget, setDropTarget] = useState<string | undefined>(undefined);
  const [pending, startTransition] = useTransition();

  // A server refresh (after a move or an edit elsewhere) replaces the local order; adjusted during render, as the
  // React docs recommend for state derived from props.
  const [shownTasks, setShownTasks] = useState(tasks);
  if (shownTasks !== tasks) {
    setShownTasks(tasks);
    setOrder(tasks);
  }

  function move(task: Task, target: Task, focusAfter?: string) {
    if (task.id === target.id) return;
    const from = order.findIndex((item) => item.id === task.id);
    const to = order.findIndex((item) => item.id === target.id);
    // Optimistic: show the new order at once; the API's answer or a reload corrects it.
    const next = [...order];
    next.splice(from, 1);
    next.splice(to, 0, task);
    setOrder(next);
    setError(undefined);
    startTransition(async () => {
      const result = await moveTask(task.id, target.position);
      if (!result.ok) {
        setOrder(tasks);
        setError(`Could not move “${task.title}”: ${result.message}`);
        return;
      }
      const positions = new Map(result.tasks.map((item) => [item.id, item]));
      setOrder(
        next
          .map((item) => positions.get(item.id) ?? item)
          .sort((a, b) => a.position - b.position),
      );
      setAnnouncement(`Moved “${task.title}” to position ${to + 1} of ${order.length}.`);
      router.refresh();
      if (focusAfter !== undefined) document.getElementById(focusAfter)?.focus();
    });
  }

  function onDrop(event: DragEvent<HTMLLIElement>, target: Task) {
    event.preventDefault();
    const task = order.find((item) => item.id === dragged);
    setDragged(undefined);
    setDropTarget(undefined);
    if (task !== undefined) move(task, target);
  }

  return (
    <>
      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>
      {error === undefined ? null : (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <ol className="task-list" aria-busy={pending}>
        {order.map((task, index) => {
          const previous = order[index - 1];
          const next = order[index + 1];
          return (
            <li
              key={task.id}
              className="task-row"
              data-dragging={dragged === task.id || undefined}
              data-drop-target={dropTarget === task.id || undefined}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', task.id);
                setDragged(task.id);
              }}
              onDragEnd={() => {
                setDragged(undefined);
                setDropTarget(undefined);
              }}
              onDragOver={(event) => {
                if (dragged === undefined) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setDropTarget(task.id);
              }}
              onDragLeave={() => setDropTarget((current) => (current === task.id ? undefined : current))}
              onDrop={(event) => onDrop(event, task)}
            >
              <span className="drag-handle" aria-hidden="true" title="Drag to reorder">
                ⋮⋮
              </span>
              <div className="task-main">
                <Link href={`/tasks/${task.id}`} className="task-title">
                  {task.title}
                </Link>
                <dl className="task-meta">
                  <div>
                    <dt>Status</dt>
                    <dd>
                      <StatusBadge status={task.status} />
                    </dd>
                  </div>
                  <div>
                    <dt>Role</dt>
                    <dd>{roleLabel(task.role)}</dd>
                  </div>
                  <div>
                    <dt>Priority</dt>
                    <dd>{PRIORITY_LABELS[task.priority]}</dd>
                  </div>
                  <div>
                    <dt>Status changed</dt>
                    <dd>
                      <time dateTime={task.statusChangedAt} suppressHydrationWarning>
                        {formatTime(task.statusChangedAt)}
                      </time>
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="task-move" role="group" aria-label={`Reorder “${task.title}”`}>
                <button
                  type="button"
                  id={`move-up-${task.id}`}
                  className="button-quiet"
                  disabled={previous === undefined || pending}
                  onClick={() => previous !== undefined && move(task, previous, `move-up-${task.id}`)}
                  aria-label={`Up: ${task.title}`}
                >
                  Up
                </button>
                <button
                  type="button"
                  id={`move-down-${task.id}`}
                  className="button-quiet"
                  disabled={next === undefined || pending}
                  onClick={() => next !== undefined && move(task, next, `move-down-${task.id}`)}
                  aria-label={`Down: ${task.title}`}
                >
                  Down
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
