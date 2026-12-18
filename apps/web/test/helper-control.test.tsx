import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HelperJob, HelperStatus } from '../src/helper/helper-api';

// The local model helper control (task 013): off, progress with cancel, each failure told apart, busy with another
// request, and a handoff draft shown for editing until a later save.
const refresh = vi.fn();
const actions = vi.hoisted(() => ({ startHelperAction: vi.fn(), cancelHelperAction: vi.fn(), saveHandoffAction: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('../src/app/actions', () => actions);

const { HelperControl } = await import('../src/helper/HelperControl');

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function job(overrides: Partial<HelperJob> = {}): HelperJob {
  return {
    id: 3, kind: 'summary', targetId: '7', runId: '7', model: 'qwen2.5-coder:7b', state: 'running', startedAt: new Date().toISOString(),
    finishedAt: null, outputTokens: 0, maxOutputTokens: 512, cutAtLimit: false, error: null, draft: null, ...overrides,
  };
}

const status = (current: HelperJob | null, enabled = true): HelperStatus => ({ enabled, model: 'qwen2.5-coder:7b', job: current });
const control = (initial: HelperStatus | string, extra: { kind?: 'summary' | 'handoff'; handoffUpdatedAt?: string | null } = {}) => render(
  <HelperControl kind={extra.kind ?? 'summary'} targetId="7" initial={initial} pollMs={20} startLabel="Summarize with the local model"
    handoffUpdatedAt={extra.handoffUpdatedAt ?? null} />,
);

describe('HelperControl', () => {
  it('points to the settings while the helper is off', () => {
    control(status(null, false));
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/settings');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('starts a request, shows its progress with a cancel button, and shows the cancel', async () => {
    const running = job({ outputTokens: 5 });
    actions.startHelperAction.mockResolvedValue({ ok: true, job: running });
    actions.cancelHelperAction.mockResolvedValue({ ok: true, status: status(running) });
    let answer: HelperStatus = status(running);
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ ok: true, data: answer }))));
    control(status(null));
    fireEvent.click(screen.getByRole('button', { name: 'Summarize with the local model' }));
    expect(await screen.findByText(/qwen2.5-coder:7b is writing: 5 of at most 512 tokens/)).toBeDefined();
    expect(screen.getByRole('progressbar').getAttribute('value')).toBe('5');
    // Cancel stays disabled until the start transition settles; a click before that is ignored.
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(actions.cancelHelperAction).toHaveBeenCalledWith(3));
    answer = status(job({ state: 'failed', finishedAt: new Date().toISOString(), error: { code: 'cancelled', message: 'Cancelled by the owner.' } }));
    expect(await screen.findByText('Cancelled.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Summarize with the local model' })).toBeDefined();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes the page when a summary is stored', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ ok: true, data: status(job({ state: 'done', finishedAt: new Date().toISOString(), outputTokens: 40 })) }))));
    control(status(job()));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it.each([
    ['unreachable', 'Ollama is not reachable.'],
    ['model_missing', 'The model is not installed.'],
    ['timeout', 'The local model took too long.'],
    ['malformed', 'The local model\'s answer could not be used.'],
  ] as const)('tells %s apart', (code, title) => {
    control(status(job({ state: 'failed', finishedAt: new Date().toISOString(), error: { code, message: `details of ${code}` } })));
    expect(screen.getByRole('alert').textContent).toBe(`${title} details of ${code}`);
  });

  it('shows the refusal when the helper is busy with another request', () => {
    control(status(job({ targetId: '99' })));
    expect(screen.getByText(/busy with another request/)).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Summarize with the local model' }).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('shows a refusal from the API', async () => {
    actions.startHelperAction.mockResolvedValue({ ok: false, message: 'The local model is busy with a handoff draft for task 4.' });
    control(status(null));
    fireEvent.click(screen.getByRole('button', { name: 'Summarize with the local model' }));
    expect((await screen.findByRole('alert')).textContent).toContain('busy with a handoff draft');
  });

  it('shows a handoff draft for editing until the handoff is saved after it', () => {
    const finishedAt = '2026-12-17T12:00:00.000Z';
    const draft = { done: 'Settings page added.', inProgress: '', nextSteps: 'Owner review.', howToVerify: 'pnpm check', openQuestions: '' };
    const done = status(job({ kind: 'handoff', state: 'done', finishedAt, draft, runId: '12' }));
    control(done, { kind: 'handoff', handoffUpdatedAt: '2026-12-17T11:00:00.000Z' });
    expect(screen.getByText(/Written by the local model qwen2.5-coder:7b from run 12/)).toBeDefined();
    expect(screen.getByLabelText<HTMLTextAreaElement>('Next steps').value).toBe('Owner review.');
    expect(screen.getByRole('button', { name: 'Save handoff' })).toBeDefined();
    cleanup();
    control(done, { kind: 'handoff', handoffUpdatedAt: '2026-12-17T12:00:01.000Z' });
    expect(screen.queryByRole('button', { name: 'Save handoff' })).toBeNull();
  });
});
