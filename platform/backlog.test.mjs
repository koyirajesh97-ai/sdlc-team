import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readImplementationBacklog } from './backlog.mjs';

test('reads stable baseline IDs and exposes dashboard task fields', async () => {
  const { tasks, epics } = await readImplementationBacklog();
  assert.ok(tasks.length >= 160);
  assert.ok(epics.length >= 32);
  assert.ok(tasks.some(({ id }) => id === 'SDLC-001'));
  assert.ok(tasks.some(({ id }) => id === 'SDLC-160'));
  assert.equal(Object.hasOwn(tasks[0], 'assignedAgent'), false);
});
