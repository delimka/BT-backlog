import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../src/api/backlog-api';
import { TaskList, type MoveTask } from '../src/backlog/TaskList';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  refresh.mockReset();
});

function task(id: string, title: string, position: number): Task {
  return {
    id,
    projectId: '1',
    title,
    description: '',
    acceptanceCriteria: '',
    department: 'product-engineering',
    role: 'developer',
    priority: 'medium',
    status: 'todo',
    position,
    sourceFile: null,
    statusChangedAt: '2026-12-15T10:00:00.000Z',
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
  };
}

const TASKS = [task('1', 'First', 0), task('2', 'Second', 1), task('3', 'Third', 2)];

function titles(): string[] {
  return within(screen.getByRole('list')).getAllByRole('link').map((link) => link.textContent ?? '');
}

describe('TaskList', () => {
  it('shows each task with its status as text, role and priority', () => {
    render(<TaskList tasks={TASKS} moveTask={vi.fn<MoveTask>()} />);
    expect(titles()).toEqual(['First', 'Second', 'Third']);
    const first = screen.getAllByRole('listitem')[0]!;
    expect(first.textContent).toContain('To do');
    expect(first.textContent).toContain('Developer');
    expect(first.textContent).toContain('Medium');
  });

  it('moves a task down with the keyboard buttons and saves the new position', async () => {
    const moveTask = vi.fn<MoveTask>().mockResolvedValue({
      ok: true,
      tasks: [task('2', 'Second', 0), task('1', 'First', 1), task('3', 'Third', 2)],
    });
    render(<TaskList tasks={TASKS} moveTask={moveTask} />);
    expect(screen.getByRole('button', { name: 'Up: First' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Down: First' }));

    expect(titles()).toEqual(['Second', 'First', 'Third']);
    expect(moveTask).toHaveBeenCalledWith('1', 1);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.getByText('Moved “First” to position 2 of 3.')).toBeDefined();
  });

  it('moves a task by dragging it onto another row', async () => {
    const moveTask = vi.fn<MoveTask>().mockResolvedValue({
      ok: true,
      tasks: [task('3', 'Third', 0), task('1', 'First', 1), task('2', 'Second', 2)],
    });
    render(<TaskList tasks={TASKS} moveTask={moveTask} />);
    const [first, , third] = screen.getAllByRole('listitem');
    const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(third!, { dataTransfer });
    fireEvent.dragOver(first!, { dataTransfer });
    fireEvent.drop(first!, { dataTransfer });

    expect(moveTask).toHaveBeenCalledWith('3', 0);
    await waitFor(() => expect(titles()).toEqual(['Third', 'First', 'Second']));
  });

  it('puts the order back and says why when the move fails', async () => {
    const moveTask = vi.fn<MoveTask>().mockResolvedValue({ ok: false, message: 'The API is not running or not reachable on this computer.' });
    render(<TaskList tasks={TASKS} moveTask={moveTask} />);
    fireEvent.click(screen.getByRole('button', { name: 'Up: Third' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not move “Third”');
    expect(titles()).toEqual(['First', 'Second', 'Third']);
  });

  it('moves past the neighbouring visible task when the list is filtered', () => {
    const moveTask = vi.fn<MoveTask>().mockResolvedValue({ ok: true, tasks: [] });
    // Positions 1 and 4 are visible; the tasks between them are filtered out.
    render(<TaskList tasks={[task('5', 'Visible A', 1), task('9', 'Visible B', 4)]} moveTask={moveTask} />);
    fireEvent.click(screen.getByRole('button', { name: 'Up: Visible B' }));
    expect(moveTask).toHaveBeenCalledWith('9', 1);
  });
});
