import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { INTAKE_KIND, LOCAL_TENANT, startIntakeWorker } from './intake.mjs';
import { createOpenAIPlanner } from './provider.mjs';
import { createIntakeServer } from './server.mjs';
import { TaskStore } from './store.mjs';

const token = 'test-owner-token-with-more-than-32-characters';
const credentials = { authorization: `Bearer ${token}` };
const plan = {
  vision: 'Help a local library track its inventory.',
  requirements: ['Support title lookup.'],
  backlog: [{
    title: 'Search for books',
    description: 'Search by title.',
    acceptanceCriteria: ['Given an existing title, a matching search returns it.'],
  }],
  openQuestions: ['Is ISBN search needed?'],
};

async function listen(store, t) {
  const server = createIntakeServer({ store, ownerToken: token });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function loadPlan(url, taskId) {
  const response = await fetch(`${url}/api/intakes/${taskId}`, { headers: credentials });
  assert.equal(response.status, 200);
  return (await response.json()).task;
}

test('product intake queues idempotently, survives database reopen, and exposes a completed plan', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'sdlc-intake-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, 'tasks.sqlite');
  let store = new TaskStore(path);
  t.after(() => store.close());
  const url = await listen(store, t);
  assert.equal((await fetch(url)).status, 200);

  const headers = { ...credentials, 'content-type': 'application/json', 'idempotency-key': 'test-submission' };
  function submit(idea) {
    return fetch(`${url}/api/intakes`, { method: 'POST', headers, body: JSON.stringify({ idea }) });
  }
  const idea = 'A catalog for a local library';
  const created = await submit(idea);
  assert.equal(created.status, 202);
  const { task } = await created.json();
  assert.equal(task.status, 'queued');
  assert.equal(Object.hasOwn(task, 'leaseToken'), false);
  assert.equal((await (await submit(idea)).json()).task.id, task.id);
  assert.equal((await submit('A different idea')).status, 409);

  store.close();
  store = new TaskStore(path);
  const reopenedUrl = await listen(store, t);
  const planner = createOpenAIPlanner({
    apiKey: 'test-provider-key',
    fetchImpl: async (endpoint, options) => {
      assert.equal(endpoint, 'https://api.openai.com/v1/responses');
      assert.equal(options.headers.authorization, 'Bearer test-provider-key');
      assert.equal(options.redirect, 'error');
      const payload = JSON.parse(options.body);
      assert.equal(payload.input, idea);
      assert.equal(payload.store, false);
      assert.equal(payload.text.format.type, 'json_schema');
      assert.equal(payload.text.format.strict, true);
      return Response.json({
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(plan) }] }],
      });
    },
  });
  const stop = startIntakeWorker(store, planner, { pollMs: 15 });
  let completed;
  try {
    for (let i = 0; i < 100; i += 1) {
      completed = await loadPlan(reopenedUrl, task.id);
      if (completed.status === 'succeeded') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  } finally {
    await stop();
  }
  assert.equal(completed.status, 'succeeded');
  assert.deepEqual(completed.output, plan);
  assert.equal(Object.hasOwn(completed, 'leaseExpiresAt'), false);
});

test('API rejects unauthorized, cross-origin, invalid and oversized input and hides other tenants', async (t) => {
  const store = new TaskStore(':memory:');
  t.after(() => store.close());
  const url = await listen(store, t);
  const endpoint = `${url}/api/intakes`;
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint, { headers: { ...credentials, origin: 'https://elsewhere.example' } })).status, 403);
  const headers = { ...credentials, 'content-type': 'application/json' };
  assert.equal((await fetch(endpoint, { method: 'POST', headers, body: '{"idea":"  "}' })).status, 400);
  assert.equal((await fetch(endpoint, { method: 'POST', headers, body: 'a'.repeat(25_000) })).status, 413);

  const other = store.create('other-tenant', { kind: INTAKE_KIND, input: { idea: 'Private' } });
  const arbitrary = store.create(LOCAL_TENANT, { kind: 'other-kind', input: { idea: 'Private' } });
  const list = await fetch(endpoint, { headers: credentials });
  assert.deepEqual(await list.json(), { tasks: [] });
  for (const task of [other, arbitrary]) {
    assert.equal((await fetch(`${endpoint}/${task.id}`, { headers: credentials })).status, 404);
  }
});

test('planner sanitizes errors and rejects malformed model output', async () => {
  const planFor = (fetchImpl) => createOpenAIPlanner({ apiKey: 'test-key', fetchImpl })('Idea', new AbortController().signal);
  await assert.rejects(planFor(async () => new Response('private provider details', { status: 429 })), {
    message: 'OpenAI rate limit or quota exceeded.',
    retryable: true,
  });
  await assert.rejects(planFor(async () => new Response('private provider details', { status: 401 })), {
    message: 'OpenAI rejected the server credential or model access.',
    retryable: false,
  });
  await assert.rejects(planFor(async () => Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: '{"vision":"Only a vision"}' }] }],
  })), {
    message: 'OpenAI returned an incomplete or invalid plan.',
    retryable: false,
  });
});

test('owner can pause, resume, and cancel an intake without crossing tenant boundaries', async (t) => {
  const store = new TaskStore(':memory:');
  t.after(() => store.close());
  const url = await listen(store, t);
  const task = store.create(LOCAL_TENANT, { kind: INTAKE_KIND, input: { idea: 'A sortable reading list' } });
  const other = store.create('another-owner', { kind: INTAKE_KIND, input: { idea: 'A different reading list' } });
  const control = (id, action, headers = credentials) =>
    fetch(`${url}/api/intakes/${id}/${action}`, { method: 'POST', headers });

  assert.equal((await control(task.id, 'pause', {})).status, 401);
  assert.equal((await control(other.id, 'cancel')).status, 404);
  assert.equal((await (await control(task.id, 'pause')).json()).task.status, 'paused');
  assert.equal(store.claim(LOCAL_TENANT), null);
  assert.equal((await (await control(task.id, 'resume')).json()).task.status, 'queued');
  const claimed = store.claim(LOCAL_TENANT);
  assert.equal(claimed.id, task.id);
  assert.equal((await control(task.id, 'pause')).status, 409);
  assert.equal((await (await control(task.id, 'cancel')).json()).task.status, 'cancelled');
  assert.equal(store.complete(LOCAL_TENANT, task.id, claimed.leaseToken, plan), null);
});
