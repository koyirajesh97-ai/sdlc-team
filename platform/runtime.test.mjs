import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IncidentStore } from './incidents.mjs';
import { CredentialVault } from './credentials.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { IntakeBudget } from './budget.mjs';
import { LOCAL_TENANT, INTAKE_KIND, startIntakeWorker } from './intake.mjs';
import { createOpenAIPlanner } from './provider.mjs';
import { TaskStore } from './store.mjs';
import { createIntakeServer } from './server.mjs';

async function waitForState(store, id, status) {
  for (let retries = 0; retries < 100; retries++) {
    const row = store.get(LOCAL_TENANT, id);
    if (row?.status === status) return row;
    await delay(10);
  }
  assert.fail(`Task did not reach ${status}: ${JSON.stringify(store.get(LOCAL_TENANT, id))}`);
}

test('intake reserves before sending, records usage, suspends on exhaustion, and resumes after a cap increase', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sdlc-intake-runtime-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'platform.sqlite');
  const store = new TaskStore(path);
  const budget = new IntakeBudget(path);
  const incidents = new IncidentStore(path);
  budget.configure(LOCAL_TENANT, 100, 100);
  const source = { title: 'Node HTTP documentation', url: 'https://nodejs.org/api/http.html', provenance: 'owner-supplied' };
  const idea = 'Create a reading list';
  let requests = 0;
  const plan = createOpenAIPlanner({
    apiKey: 'synthetic',
    fetchImpl: async (_url, options) => {
      requests++;
      assert.equal(budget.snapshot(LOCAL_TENANT).reservedMicros, requests * 100);
      assert.deepEqual(JSON.parse(JSON.parse(options.body).input), { idea, ownerSuppliedReferences: [source] });
      return Response.json({
        status: 'completed',
        usage: { input_tokens: 24, output_tokens: 44 },
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
          vision: 'Track books',
          requirements: ['Save a title'],
          backlog: [{ title: 'Add a book', description: 'Save the title', acceptanceCriteria: ['Saved title is visible'] }],
          openQuestions: [],
        }) }] }],
      });
    },
  });
  const stop = startIntakeWorker(store, plan, {
    budget,
    pollMs: 5,
  });
  try {
    const first = store.create(LOCAL_TENANT, { kind: INTAKE_KIND, input: { idea, sources: [source] } });
    await waitForState(store, first.id, 'succeeded');
    const second = store.create(LOCAL_TENANT, { kind: INTAKE_KIND, input: { idea, sources: [source] } });
    await waitForState(store, second.id, 'paused');
    assert.equal(requests, 1);
    assert.equal(incidents.countOpen(LOCAL_TENANT), 1);
    const [incident] = incidents.list(LOCAL_TENANT);
    assert.equal(incident.taskId, second.id);
    assert.equal(incident.outcome, 'suspended');
    assert.equal(incidents.transition('other', incident.id, 'acknowledge'), null);
    assert.equal(incidents.transition(LOCAL_TENANT, incident.id, 'acknowledge').status, 'acknowledged');
    assert.equal(incidents.transition(LOCAL_TENANT, incident.id, 'resolve').status, 'resolved');
    budget.configure(LOCAL_TENANT, 200, 100);
    store.resume(LOCAL_TENANT, second.id);
    await waitForState(store, second.id, 'succeeded');
    assert.equal(requests, 2);
    assert.deepEqual({ ...budget.usage(LOCAL_TENANT) }, { reportedRequests: 2, inputTokens: 48, outputTokens: 88 });
  } finally {
    await stop();
    incidents.close();
    budget.close();
    store.close();
  }
});

test('the credential command stores a standard-input secret without printing it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sdlc-credential-command-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'platform.sqlite');
  const key = randomBytes(32);
  const secret = 'synthetic-provider-key';
  const script = fileURLToPath(new URL('./configure-provider.mjs', import.meta.url));
  const env = { SDLC_DATABASE: path, SDLC_CREDENTIAL_KEY: key.toString('base64url') };
  async function invoke(verb, input) {
    const child = spawn(process.execPath, [script, verb, 'openai'], { env, stdio: 'pipe' });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.stdin.end(input);
    const [status] = await once(child, 'close');
    assert.equal(status, 0, output);
    assert.ok(!output.includes(secret));
  }
  await invoke('set', secret + '\n');
  const vault = new CredentialVault(path, { key });
  try {
    assert.equal(vault.get(LOCAL_TENANT, 'openai'), secret);
    await invoke('delete');
    assert.equal(vault.get(LOCAL_TENANT, 'openai'), null);
  } finally {
    vault.close();
  }
});

test('recovered intake finishes from a persisted plan checkpoint without sending another request', async () => {
  let now = 500;
  const store = new TaskStore(':memory:', { clock: () => now });
  const entry = store.create(LOCAL_TENANT, { kind: INTAKE_KIND, input: { idea: 'Document trail labels' } });
  const claim = store.claim(LOCAL_TENANT, { leaseMs: 10 });
  const plan = { vision: 'Keep a clear audit trail' };
  assert.equal(store.checkpoint(LOCAL_TENANT, entry.id, claim.leaseToken, { stage: 'plan-ready', plan }), true);
  now += 11;
  let requests = 0;
  const stop = startIntakeWorker(store, () => {
    requests++;
    return plan;
  }, { pollMs: 5 });
  try {
    const completed = await waitForState(store, entry.id, 'succeeded');
    assert.deepEqual(completed.output, plan);
    assert.equal(requests, 0);
  } finally {
    await stop();
    store.close();
  }
});

test('the standalone entry point keeps the authenticated console usable without credentials', async (t) => {
  const { createServer } = await import('node:net');
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const directory = await mkdtemp(join(tmpdir(), 'sdlc-unconfigured-'));
  const token = 'synthetic-owner-with-no-provider-credential';
  const script = fileURLToPath(new URL('./main.mjs', import.meta.url));
  const child = spawn(process.execPath, [script], {
    env: { SDLC_DATABASE: join(directory, 'db.sqlite'), SDLC_PORT: String(port), SDLC_OWNER_TOKEN: token },
    stdio: 'pipe',
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    child.kill('SIGTERM');
    await exited;
    await rm(directory, { recursive: true, force: true });
  });
  const endpoint = `http://127.0.0.1:${port}/api/intakes`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  let response;
  for (let i = 0; i < 100 && !response; i++) {
    response = await fetch(endpoint, { headers }).catch(() => null);
    if (!response) await delay(20);
  }
  assert.ok(response, 'standalone listener started');
  assert.deepEqual(await response.json(), { planningEnabled: false, tasks: [] });
  const submitted = await fetch(endpoint, {
    method: 'POST', headers, body: JSON.stringify({ idea: 'Manage a community book swap' }),
  });
  assert.equal(submitted.status, 202);
  assert.equal((await submitted.json()).task.status, 'queued');
});

test('a provider request deadline creates an authenticated owner-visible incident', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'sdlc-timeout-incident-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const database = join(folder, 'platform.sqlite');
  const store = new TaskStore(database);
  const incidents = new IncidentStore(database);
  const token = 'synthetic-owner-token-for-timeout-incident';
  const server = createIntakeServer({ store, incidents, ownerToken: token });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const planner = createOpenAIPlanner({
    apiKey: 'synthetic-no-network',
    timeoutMs: 20,
    fetchImpl: (_url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  });
  const entry = store.create(LOCAL_TENANT, { kind: INTAKE_KIND, input: { idea: 'Track library holds' }, maxAttempts: 1 });
  const stop = startIntakeWorker(store, planner, { pollMs: 5 });
  try {
    await waitForState(store, entry.id, 'failed');
    const endpoint = `http://127.0.0.1:${server.address().port}/api/incidents`;
    assert.equal((await fetch(endpoint)).status, 401);
    const data = await (await fetch(endpoint, { headers: { authorization: `Bearer ${token}` } })).json();
    assert.equal(data.openCount, 1);
    assert.equal(data.incidents[0].taskId, entry.id);
    assert.equal(data.incidents[0].message, 'The OpenAI request timed out.');
    assert.equal(data.incidents[0].status, 'open');
  } finally {
    await stop();
    await new Promise((resolve) => server.close(resolve));
    incidents.close();
    store.close();
  }
});
