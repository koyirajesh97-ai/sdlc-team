import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { IntakeBudget } from './budget.mjs';

test('concurrent processes share one persistent estimate cap', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'sdlc-budget-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const database = join(folder, 'work.sqlite');
  const budget = new IntakeBudget(database);
  t.after(() => budget.close());
  assert.equal(budget.reserve('unconfigured', 'one', 1), 'unconfigured');
  budget.configure('owner', 100, 60);
  const command = promisify(execFile);
  const module = new URL('./budget.mjs', import.meta.url).href;
  const source = `import { IntakeBudget } from ${JSON.stringify(module)};
    const budget = new IntakeBudget(process.argv[1]);
    console.log(budget.reserve('owner', process.argv[2], 1));
    budget.close();`;
  const results = await Promise.all(['one', 'two'].map(async (id) => {
    const { stdout } = await command(process.execPath, ['--input-type=module', '-e', source, database, id]);
    return { id, status: stdout.trim() };
  }));
  assert.deepEqual(results.map(({ status }) => status).sort(), ['exhausted', 'reserved']);
  const charged = results.find(({ status }) => status === 'reserved').id;
  assert.equal(budget.reserve('owner', charged, 1), 'duplicate');
  assert.equal(budget.snapshot('owner').reservedMicros, 60);
  budget.configure('owner', 120, 60);
  assert.equal(budget.reserve('owner', charged, 2), 'reserved');
  assert.equal(budget.snapshot('owner').reservedMicros, 120);
  assert.equal(budget.reserve('owner', charged, 3), 'exhausted');
  assert.throws(() => budget.configure('owner', '1.25', 1), TypeError);
});

test('token accounting is idempotent and isolated by tenant', () => {
  const budget = new IntakeBudget(':memory:');
  try {
    const counts = { inputTokens: 24, outputTokens: 19 };
    budget.recordUsage('one', 'task', 1, counts);
    budget.recordUsage('one', 'task', 1, counts);
    budget.recordUsage('one', 'task', 2, counts);
    budget.recordUsage('two', 'task', 1, counts);
    assert.deepEqual({ ...budget.usage('one') }, { reportedRequests: 2, inputTokens: 48, outputTokens: 38 });
    assert.deepEqual({ ...budget.usage('two') }, { reportedRequests: 1, ...counts });
  } finally {
    budget.close();
  }
});
