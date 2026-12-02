import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { TaskConflictError, TaskStore } from './store.mjs';

function setup(t, path = ':memory:') {
  let now = 100_000;
  const connect = () => {
    const store = new TaskStore(path, { clock: () => now });
    t.after(() => store.close());
    return store;
  };
  return { store: connect(), connect, advance: amount => { now += amount; } };
}

const intake = { kind: 'product-intake', input: { idea: 'Internal asset inventory' } };
const tenant = 'one';

test('creation is tenant-scoped and repeated requests preserve the original task', t => {
  const { store } = setup(t);
  const request = { ...intake, idempotencyKey: 'intake' };
  const task = store.create(tenant, request);
  assert.equal(store.create(tenant, request).id, task.id);
  assert.throws(() => store.create(tenant, { ...request, input: {} }), TaskConflictError);
  const other = store.create('two', request);
  assert.notEqual(other.id, task.id);
  assert.equal(store.get('two', task.id), null);
  assert.deepEqual(store.list('two').map(task => task.id), [other.id]);
  assert.throws(() => store.create('two', { ...request, idempotencyKey: 'dependent', dependsOn: [task.id] }),
    TaskConflictError);
  assert.equal(store.list('two').length, 1);
});

test('dependency order and terminal dependency failure are enforced', t => {
  const { store } = setup(t);
  const root = store.create(tenant, intake);
  const dependent = store.create(tenant, { ...intake, dependsOn: [root.id] });
  const descendant = store.create(tenant, { ...intake, dependsOn: [dependent.id] });
  const claim = store.claim(tenant);
  assert.equal(claim.id, root.id);
  assert.equal(store.claim(tenant), null);
  assert.equal(store.complete(tenant, root.id, claim.leaseToken, { result: 'ready' }).status, 'succeeded');
  assert.equal(store.get(tenant, root.id).output.result, 'ready');
  const second = store.claim(tenant);
  assert.equal(second.id, dependent.id);
  store.fail(tenant, second.id, second.leaseToken, 'Provider rejected request', { retryable: false });
  assert.equal(store.get(tenant, descendant.id).status, 'cancelled');
  const newChild = store.create(tenant, { ...intake, dependsOn: [descendant.id] });
  assert.equal(newChild.status, 'cancelled');
  assert.equal(store.claim(tenant), null);
});

test('retry backoff, kind filtering and attempt limits apply', t => {
  const { store, advance } = setup(t);
  const original = store.create(tenant, { ...intake, maxAttempts: 2 });
  assert.equal(store.claim(tenant, { kind: 'different' }), null);
  const task = store.claim(tenant, { kind: intake.kind });
  assert.equal(task.attempt, 1);
  const pending = store.fail(tenant, task.id, task.leaseToken, 'Rate limit');
  assert.equal(pending.status, 'queued');
  advance(999);
  assert.equal(store.claim(tenant), null);
  advance(1);
  const retry = store.claim(tenant);
  assert.equal(retry.id, original.id);
  assert.equal(retry.attempt, 2);
  assert.equal(store.fail(tenant, retry.id, retry.leaseToken, 'Rate limit').status, 'failed');
  assert.equal(store.claim(tenant), null);
});

test('queues persist across connections and stale leases are fenced', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { store, connect, advance } = setup(t, join(dir, 'tasks.db'));
  const original = store.create(tenant, intake);
  const first = store.claim(tenant, { leaseMs: 10 });
  const restarted = connect();
  assert.equal(restarted.get(tenant, original.id).status, 'running');
  assert.equal(restarted.claim(tenant), null);
  assert.equal(store.heartbeat(tenant, original.id, first.leaseToken, 20), true);
  assert.equal(store.heartbeat('two', original.id, first.leaseToken, 20), false);
  advance(20);
  assert.equal(store.complete(tenant, original.id, first.leaseToken, {}), null);
  const second = restarted.claim(tenant, { leaseMs: 10 });
  assert.equal(second.id, original.id);
  assert.notEqual(second.leaseToken, first.leaseToken);
  assert.equal(store.heartbeat(tenant, original.id, first.leaseToken, 20), false);
  assert.equal(store.complete(tenant, original.id, first.leaseToken, {}), null);
  assert.equal(restarted.complete(tenant, original.id, second.leaseToken, { done: true }).status, 'succeeded');
  assert.equal(store.get(tenant, original.id).output.done, true);
});

test('pausing controls queued work and cancellation invalidates a running lease', t => {
  const { store } = setup(t);
  const { id } = store.create(tenant, intake);
  assert.equal(store.pause(tenant, id).status, 'paused');
  assert.equal(store.claim(tenant), null);
  assert.equal(store.resume('two', id), null);
  assert.equal(store.resume(tenant, id).status, 'queued');
  const leased = store.claim(tenant);
  assert.equal(store.pause(tenant, id), null);
  assert.equal(store.cancel(tenant, id).status, 'cancelled');
  assert.equal(store.complete(tenant, id, leased.leaseToken, {}), null);
  assert.equal(store.resume(tenant, id), null);
});

test('an expired last attempt fails and cancels its dependents', t => {
  const { store, advance } = setup(t);
  const root = store.create(tenant, { ...intake, maxAttempts: 1 });
  const child = store.create(tenant, { ...intake, dependsOn: [root.id] });
  store.claim(tenant, { leaseMs: 10 });
  advance(10);
  assert.equal(store.claim(tenant), null);
  assert.equal(store.get(tenant, root.id).status, 'failed');
  assert.equal(store.get(tenant, root.id).error, 'Worker lease expired');
  assert.equal(store.get(tenant, child.id).status, 'cancelled');
});


test('concurrent worker processes cannot claim the same task and an abandoned claim recovers', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-store-process-'));
  const path = join(dir, 'tasks.db');
  const { store, advance } = setup(t, path);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = store.create(tenant, intake);
  const run = promisify(execFile);
  const worker = `
    import { TaskStore } from ${JSON.stringify(new URL('./store.mjs', import.meta.url).href)};
    const store = new TaskStore(process.argv[1], { clock: () => 100_000 });
    process.stdout.write(JSON.stringify(store.claim(process.argv[2], { leaseMs: 100 })));
    store.close();
  `;
  const launch = () => run(process.execPath, ['--input-type=module', '--eval', worker, path, tenant]);
  const results = await Promise.all([launch(), launch()]);
  const claims = results.map(({ stdout }) => JSON.parse(stdout)).filter(Boolean);
  assert.equal(claims.length, 1);
  assert.equal(claims[0].id, original.id);
  assert.equal(store.claim(tenant), null);
  advance(100);
  const replacement = store.claim(tenant);
  assert.equal(replacement.id, original.id);
  assert.equal(replacement.attempt, 2);
  assert.notEqual(replacement.leaseToken, claims[0].leaseToken);
});
