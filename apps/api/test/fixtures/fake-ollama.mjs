import { createServer } from 'node:http';

// A fake Ollama server for tests (task 013): answers POST /api/chat the way Ollama streams it, one JSON object per
// line. The model name picks what it does, so tests switch behaviour through the app's own model setting:
//   missing    404 with Ollama's "model not found" error
//   garbled    a line that is not JSON
//   cut        one piece of text, then the answer ends without "done"
//   failing    an error line in the middle of the answer
//   hold       one piece of text, then waits until release() or the client goes away
//   wrong      a handoff answer without the five fields
//   any other  a short summary, or with a "format" a handoff object, split into pieces
// No model is run and nothing leaves this computer.

export const SUMMARY_TEXT = 'The agent added the settings page. Two commits. No open problems.';
export const HANDOFF_DRAFT = {
  done: 'Settings page added.',
  inProgress: '',
  nextSteps: 'Owner review.',
  howToVerify: 'pnpm check',
  openQuestions: '',
};

const line = (value) => `${JSON.stringify(value)}\n`;
const piece = (model, content) => line({ model, created_at: new Date().toISOString(), message: { role: 'assistant', content }, done: false });
const done = (model, count) => line({ model, created_at: new Date().toISOString(), message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', eval_count: count });

/** Starts the fake on a free loopback port (or `port`). `requests` records every chat body it received. */
export async function startFakeOllama(port = 0) {
  const requests = [];
  const waiting = new Set();
  const server = createServer((request, response) => {
    let text = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => { text += chunk; });
    request.on('end', () => {
      if (request.method !== 'POST' || request.url !== '/api/chat') {
        response.writeHead(404, { 'content-type': 'application/json' }).end(line({ error: 'not found' }));
        return;
      }
      const body = JSON.parse(text);
      requests.push(body);
      const model = body.model;
      if (model === 'missing') {
        response.writeHead(404, { 'content-type': 'application/json' }).end(line({ error: `model '${model}' not found` }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/x-ndjson' });
      if (model === 'garbled') { response.end('this is not json\n'); return; }
      if (model === 'cut') { response.end(piece(model, 'Half an')); return; }
      if (model === 'failing') { response.write(piece(model, 'Start')); response.end(line({ error: 'model runner has unexpectedly stopped' })); return; }
      if (model === 'hold') {
        response.write(piece(model, 'Working'));
        const finish = () => { waiting.delete(finish); if (!response.writableEnded) response.end(piece(model, ' done.') + done(model, 2)); };
        waiting.add(finish);
        response.on('close', () => waiting.delete(finish));
        return;
      }
      const answer = model === 'wrong' ? '{"done": 1}' : body.format === undefined ? SUMMARY_TEXT : JSON.stringify(HANDOFF_DRAFT);
      const parts = answer.match(/.{1,12}/gs) ?? [];
      response.end(parts.map((part) => piece(model, part)).join('') + done(model, parts.length));
    });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const { port: bound } = server.address();
  return {
    url: `http://127.0.0.1:${bound}`,
    requests,
    /** Lets every held answer finish. */
    release() { for (const finish of [...waiting]) finish(); },
    /** Whether a held answer is still waiting (false once the client went away or it was released). */
    holding() { return waiting.size > 0; },
    close() {
      for (const finish of [...waiting]) finish();
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
