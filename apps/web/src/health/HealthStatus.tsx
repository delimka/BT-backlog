import type { ApiHealth } from './api-health';

const UNREACHABLE_DETAIL = {
  timeout: 'The API did not answer in time.',
  no_response: 'The API is not running or not reachable on this computer.',
  unexpected_response: 'The API answered with an unexpected response.',
} as const;

function describe(health: ApiHealth): { summary: string; detail: string } {
  switch (health.state) {
    case 'ok':
      return { summary: 'Working', detail: 'The API and the database are running.' };
    case 'database_down':
      return { summary: 'Database not reachable', detail: 'The API is running but cannot reach the database.' };
    case 'misconfigured':
      return {
        summary: 'Configuration error',
        detail: `${health.message}. Fix it in the .env file (docs/settings.md lists every setting) and restart the web app.`,
      };
    case 'unreachable':
      return { summary: 'API not reachable', detail: UNREACHABLE_DETAIL[health.reason] };
  }
}

export function HealthStatus({ health }: { health: ApiHealth }) {
  const { summary, detail } = describe(health);
  return (
    <section aria-labelledby="system-status-heading" className="status" data-state={health.state}>
      <h2 id="system-status-heading">System status</h2>
      <p role="status">
        <strong>{summary}.</strong> {detail}
      </p>
    </section>
  );
}
