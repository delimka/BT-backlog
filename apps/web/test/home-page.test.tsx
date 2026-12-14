import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HomePage from '../src/app/page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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
});
