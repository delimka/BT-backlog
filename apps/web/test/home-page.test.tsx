import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import HomePage from '../src/app/page';

// Server actions need the Next.js server; the page only passes them to the form.
vi.mock('../src/app/actions', () => ({ createProjectAction: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** `/health` answers with `health`; `/projects` with an empty list, unless the API is unreachable. */
function apiFetch(health: () => Promise<Response>) {
  return vi.fn<typeof fetch>((input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/health')) return health();
    return health().then(() => Response.json([]));
  });
}

async function renderHome(fetchImpl: typeof fetch): Promise<void> {
  vi.stubGlobal('fetch', fetchImpl);
  render(await HomePage());
}

describe('home page', () => {
  it('shows that the API and database work', async () => {
    await renderHome(apiFetch(() => Promise.resolve(Response.json({ status: 'ok', database: 'up' }, { status: 200 }))));
    expect(screen.getByRole('heading', { level: 1, name: 'Backlog' })).toBeDefined();
    const status = screen.getByRole('status');
    expect(within(status).getByText('Working.')).toBeDefined();
  });

  it('shows that the database is not reachable', async () => {
    await renderHome(apiFetch(() => Promise.resolve(Response.json({ status: 'error', database: 'down' }, { status: 503 }))));
    expect(within(screen.getByRole('status')).getByText('Database not reachable.')).toBeDefined();
  });

  it('shows that the API is not reachable', async () => {
    await renderHome(apiFetch(() => Promise.reject(new TypeError('fetch failed'))));
    const status = screen.getByRole('status');
    expect(within(status).getByText('API not reachable.')).toBeDefined();
    expect(status.textContent).toContain('not running or not reachable');
    expect(screen.getByRole('alert').textContent).toContain('Could not load the projects.');
  });

  it('shows a configuration error instead of failing when api.apiPort is invalid', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'backlog-web-config-'));
    writeFileSync(join(folder, 'backlog.config.json'), JSON.stringify({ api: { apiPort: 'not-a-port' } }));
    vi.stubEnv('BT_CONFIG_FILE', join(folder, 'backlog.config.json'));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const fetchImpl = vi.fn<typeof fetch>();
    await renderHome(fetchImpl);
    expect(screen.getByRole('heading', { level: 1, name: 'Backlog' })).toBeDefined();
    const status = screen.getByRole('status');
    expect(within(status).getByText('Configuration error.')).toBeDefined();
    expect(status.textContent).toContain('api.apiPort');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('lists the projects with links, and says so when there are none', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input) =>
        Promise.resolve(
          (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).endsWith('/health')
            ? Response.json({ status: 'ok', database: 'up' })
            : Response.json([
                { id: '7', name: 'Shop', repositoryPath: 'C:/dev/shop', cancelledAt: null, createdAt: '', updatedAt: '' },
              ]),
        ),
      ),
    );
    render(await HomePage());
    expect(screen.getByRole('link', { name: 'Shop' }).getAttribute('href')).toBe('/projects/7');
    cleanup();
    await renderHome(apiFetch(() => Promise.resolve(Response.json({ status: 'ok', database: 'up' }))));
    expect(screen.getByText(/^No projects yet\./)).toBeDefined();
  });
});
