'use client';

import { useEffect } from 'react';

/** Error boundary for every page: an unexpected failure the page itself did not turn into an error state. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="load-error" role="alert">
      <h1>This page could not be shown</h1>
      <p>Check that the API is running, then try again.</p>
      <button type="button" className="button-primary" onClick={() => retry()}>
        Try again
      </button>
    </div>
  );
}
