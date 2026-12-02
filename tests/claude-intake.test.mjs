import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createIntakeServer } from '../platform/server.mjs';
import { TaskStore } from '../platform/store.mjs';

const helper = fileURLToPath(new URL('../plugins/sdlc-team/tools/sdlc-intake.mjs', import.meta.url));
const ownerToken = 'synthetic-claude-smoke-owner-token';

async function invoke(args, env, input) {
  const child = spawn(process.execPath, [helper, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', value => { stdout += value; });
  child.stderr.setEncoding('utf8').on('data', value => { stderr += value; });
  child.stdin.end(input);
  const [code] = await once(child, 'close');
  return { code, stdout, stderr };
}

test('Claude intake helper submits and retrieves a durable work item with the owner token', async t => {
  const store = new TaskStore(':memory:');
  const server = createIntakeServer({ store, ownerToken });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    store.close();
  });

  const env = { ...process.env, SDLC_OWNER_TOKEN: ownerToken, SDLC_PORT: String(server.address().port) };
  const idea = 'Organize a recipe library with tags and search.';
  const payload = JSON.stringify({ idea, idempotencyKey: 'claude-recipe' });
  const created = await invoke(['submit'], env, payload);
  assert.equal(created.code, 0, created.stderr);
  const { task } = JSON.parse(created.stdout);
  assert.equal(task.input.idea, idea);
  assert.equal(JSON.parse((await invoke(['submit'], env, payload)).stdout).task.id, task.id);
  assert.equal(JSON.parse((await invoke(['get', task.id], env)).stdout).task.id, task.id);
  assert.deepEqual(JSON.parse((await invoke(['list'], env)).stdout).tasks.map(item => item.id), [task.id]);
  const missing = await invoke(['get', 'missing'], env);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /Intake not found/);
  const unauthorized = await invoke(['list'], { ...env, SDLC_OWNER_TOKEN: ownerToken + '-wrong' });
  assert.equal(unauthorized.code, 1);
  assert.match(unauthorized.stderr, /rejected SDLC_OWNER_TOKEN/);
  assert.doesNotMatch(unauthorized.stderr, /synthetic-claude/);
});
