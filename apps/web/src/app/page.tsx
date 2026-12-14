import { HealthStatus } from '../health/HealthStatus';
import { apiBaseUrl, fetchApiHealth } from '../health/api-health';

// The status is read on every request; a cached page would show a stale state.
export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const health = await fetchApiHealth(apiBaseUrl(process.env));
  return (
    <main>
      <h1>Backlog</h1>
      <HealthStatus health={health} />
    </main>
  );
}
