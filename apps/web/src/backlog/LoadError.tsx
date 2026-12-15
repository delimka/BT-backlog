/** Error state of a list or page whose data could not be read from the API. */
export function LoadError({ what, message }: { what: string; message: string }) {
  return (
    <div className="load-error" role="alert">
      <p>
        <strong>Could not load {what}.</strong> {message}
      </p>
      <p>Check that the API is running (pnpm dev:api), then reload the page.</p>
    </div>
  );
}
