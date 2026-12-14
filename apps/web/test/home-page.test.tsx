import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HomePage from '../src/app/page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function renderHome(fetchImpl: typeof fetch): Promise<void> {
  vi.stubGlobal('fetch', fetchImpl);
  render(await HomePage());
}

describe('home page', () => {
  it('shows that the API and database work', async () => {
    await renderHome(
      vi.fn<typeof fetch>().mockResolvedValue(Response.json({ status: 'ok', database: 'up' }, { status: 200 })),
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Backlog' })).toBeDefined();
    const status = screen.getByRole('status');
    expect(within(status).getByText('Working.')).toBeDefined();
  });

  it('shows that the database is not reachable', async () => {
    await renderHome(
      vi.fn<typeof fetch>().mockResolvedValue(Response.json({ status: 'error', database: 'down' }, { status: 503 })),
    );
    expect(within(screen.getByRole('status')).getByText('Database not reachable.')).toBeDefined();
  });

  it('shows that the API is not reachable', async () => {
    await renderHome(vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed')));
    const status = screen.getByRole('status');
    expect(within(status).getByText('API not reachable.')).toBeDefined();
    expect(status.textContent).toContain('not running or not reachable');
  });

  it('shows a configuration error instead of failing when API_PORT is invalid', async () => {
    vi.stubEnv('API_PORT', 'not-a-port');
    const fetchImpl = vi.fn<typeof fetch>();
    await renderHome(fetchImpl);
    expect(screen.getByRole('heading', { level: 1, name: 'Backlog' })).toBeDefined();
    const status = screen.getByRole('status');
    expect(within(status).getByText('Configuration error.')).toBeDefined();
    expect(status.textContent).toContain('API_PORT');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
