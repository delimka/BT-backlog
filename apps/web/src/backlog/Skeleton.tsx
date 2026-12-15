import type { ReactNode } from 'react';

/**
 * Loading placeholders shaped like the page they stand in for (heading, rows, form fields), so the layout does
 * not jump when the data arrives. The visible "Loading" text is for screen readers only; the blocks are hidden.
 */

export function SkeletonPage({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="skeleton-page" aria-busy="true">
      <p role="status" className="visually-hidden">
        Loading {label}…
      </p>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

export function SkeletonBlock({ width = '100%', height = '1rem' }: { width?: string; height?: string }) {
  return <span className="skeleton" style={{ width, height }} />;
}

export function SkeletonHeading({ width = '40%' }: { width?: string }) {
  return <SkeletonBlock width={width} height="2rem" />;
}

/** Rows like the task and project lists. */
export function SkeletonRows({ count }: { count: number }) {
  return (
    <ol className="skeleton-rows">
      {Array.from({ length: count }, (_, index) => (
        <li key={index} className="task-row">
          <SkeletonBlock width="60%" />
          <SkeletonBlock width="85%" height="0.75rem" />
        </li>
      ))}
    </ol>
  );
}

/** Labels and fields like the forms. */
export function SkeletonFields({ count }: { count: number }) {
  return (
    <div className="form">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="field">
          <SkeletonBlock width="8rem" height="0.875rem" />
          <SkeletonBlock height="2.5rem" />
        </div>
      ))}
    </div>
  );
}
