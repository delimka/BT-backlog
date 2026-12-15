import { STATUS_LABELS, type TaskStatus } from '../api/vocabulary';

/** The status as words; the colour only repeats it (WCAG 1.4.1: not conveyed by colour alone). */
export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span className="status-badge" data-status={status}>
      {STATUS_LABELS[status]}
    </span>
  );
}
