import { callApi, type ApiResult } from '../api/backlog-api';
import type { Provider, Run, RunEvent } from './run-types';

const pathId = (id: string) => encodeURIComponent(id);
export const getRun = (id: string) => callApi<Run>('GET', `/runs/${pathId(id)}`);
export const listProjectRuns = (projectId: string) => callApi<Run[]>('GET', `/projects/${pathId(projectId)}/runs`);
export const listRuns = (taskId: string) => callApi<Run[]>('GET', `/tasks/${pathId(taskId)}/runs`);
export const startRun = (taskId: string, provider: Provider) => callApi<{ run: Run }>('POST', `/tasks/${pathId(taskId)}/runs`, { provider });

export async function storedEvents(id: string): Promise<ApiResult<RunEvent[]>> {
  const events: RunEvent[] = [];
  let after = 0;
  for (;;) {
    const page = await callApi<RunEvent[]>('GET', `/runs/${pathId(id)}/events?after=${after}`);
    if (!page.ok) return page;
    events.push(...page.data);
    // The API sets the page size; an empty page means every stored event has been read.
    if (page.data.length === 0) return { ok: true, data: events };
    after = page.data.at(-1)!.sequence;
  }
}
