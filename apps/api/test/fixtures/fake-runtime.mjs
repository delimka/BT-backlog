// A fake agent runtime for the run tests: writes a scripted events.jsonl like the real runtime and changes the
// task file's status. FAKE_RUNTIME_SCENARIO picks the script. No provider, account or network is used.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const value = (flag) => args[args.indexOf(flag) + 1];
const workspace = value('--workspace');
const task = join(workspace, value('--task'));
const start = value('--start');
const other = start === 'claude' ? 'codex' : 'claude';
const runDirectory = join(workspace, 'docs', '.agent-runs', value('--run-id'));
const events = join(runDirectory, 'events.jsonl');
const scenario = process.env.FAKE_RUNTIME_SCENARIO ?? 'switch';
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let seq = 0;
const emit = (event) => {
  seq += 1;
  appendFileSync(events, JSON.stringify({ schema: 'bt-run-events/1', seq, time: new Date().toISOString(), ...event }) + '\n');
  sleep(30);
};
const setStatus = (status) => writeFileSync(task, readFileSync(task, 'utf8').replace(/^status: .*$/m, `status: ${status}`));
// What an agent does at a checkpoint: edits the handoff values in place.
const setHandoff = (label, text) =>
  writeFileSync(task, readFileSync(task, 'utf8').replace(new RegExp(`^- \\*\\*${label}:\\*\\*.*$`, 'm'), `- **${label}:** ${text}`));

writeFileSync(join(workspace, 'fake-runtime-args.json'), JSON.stringify({ args, env: Object.keys(process.env) }));
if (scenario === 'crash') {
  process.stderr.write('fatal: the fake runtime crashed\n');
  process.exit(3);
}
mkdirSync(runDirectory);
emit({ type: 'run.started', task: value('--task'), workspace, run_directory: runDirectory, profile: null,
  providers: [start, other], order: 'start', permissions: { approval: null, claude_mode: 'acceptEdits',
    codex_mode: 'sandbox', network: 'closed', write_dirs: [] } });
emit({ type: 'attempt.started', provider: start, attempt: 1 });
if (scenario === 'interactive') {
  const deadline = Date.now() + 40_000;
  while (!existsSync(join(runDirectory, 'continue'))) {
    if (Date.now() > deadline) throw new Error('Browser test did not release the fake runtime');
    sleep(25);
  }
}
if (scenario === 'fail' || (scenario === 'interactive' && existsSync(join(runDirectory, 'fail')))) {
  emit({ type: 'attempt.finished', provider: start, attempt: 1, outcome: 'failed' });
  setStatus('blocked');
  emit({ type: 'run.failed', exit_code: 1, error: `${start} subscription login could not be verified` });
  process.exit(1);
}
if (scenario === 'odd') {
  appendFileSync(events, '{"schema":"bt-run-events/9","seq":3,"type":"progress"}\nnot json\n');
  seq += 2;
}
if (scenario === 'slow') sleep(2500);
// Writes steadily for a few seconds, so a test can restart the API while lines arrive.
if (scenario === 'stream') {
  for (let step = 1; step <= Number(process.env.FAKE_RUNTIME_STEPS ?? 60); step += 1) {
    emit({ type: 'progress', provider: start, attempt: 1, kind: 'message', text: `Step ${step}` });
    sleep(50);
  }
}
if (scenario === 'handoff') {
  setHandoff('Done', 'Wrote the parser');
  setHandoff('Next steps', 'Write the report');
  // Long enough for the worker to see the file unchanged at two polls.
  sleep(1500);
}
emit({ type: 'progress', provider: start, attempt: 1, kind: 'tool', text: 'shell: pnpm lint' });
if (scenario === 'interactive') emit({ type: 'progress', provider: start, attempt: 1, kind: 'message', text: `Checking ${'long-folder-name/'.repeat(15)}` });
emit({ type: 'attempt.finished', provider: start, attempt: 1, outcome: 'quota' });
emit({ type: 'provider.switched', from: start, to: other, reason: 'quota', detail: 'usage limit reached' });
emit({ type: 'attempt.started', provider: other, attempt: 2 });
emit({ type: 'progress', provider: other, attempt: 2, kind: 'message', text: 'Implemented the change.' });
emit({ type: 'attempt.finished', provider: other, attempt: 2, outcome: 'success' });
if (scenario === 'handoff') setHandoff('Done', 'Wrote the parser and the report');
setStatus('review');
// A partial line first: the reader must wait for its end.
appendFileSync(events, JSON.stringify({ schema: 'bt-run-events/1', seq: seq + 1, time: new Date().toISOString(),
  type: 'run.finished', exit_code: 0, status: 'review', provider: other }).slice(0, 40));
sleep(700);
const finished = JSON.stringify({ schema: 'bt-run-events/1', seq: seq + 1, time: new Date().toISOString(),
  type: 'run.finished', exit_code: 0, status: 'review', provider: other });
writeFileSync(events, readFileSync(events, 'utf8').slice(0, -40) + finished.slice(0, -1) + ', "final_message": "Implemented the change.", "output_file": null, "commits": [{"repository": "repo", "sha": "abc123", "subject": "Add the change"}]}\n');
process.exit(0);
