import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { backupPlatformDatabase } from './backup.mjs';
import { TaskStore } from './store.mjs';

test('snapshots a live WAL database, recovers verified state, and preserves an existing backup', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'sdlc-backup-test-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const source = join(directory, 'live.sqlite');
  const destination = join(directory, 'archive.sqlite');
  const active = new TaskStore(source);
  t.after(() => active.close());
  const before = active.create('local-owner', { kind: 'product-intake', input: { idea: 'Before backup' } });
  assert.equal(await backupPlatformDatabase(source, destination), destination);
  if (process.platform !== 'win32') assert.equal((await stat(destination)).mode & 0o777, 0o600);

  const after = active.create('local-owner', { kind: 'product-intake', input: { idea: 'After backup' } });
  await assert.rejects(backupPlatformDatabase(source, destination), { code: 'EEXIST' });
  const recovered = new TaskStore(destination);
  try {
    assert.equal(recovered.get('local-owner', before.id).input.idea, 'Before backup');
    assert.equal(recovered.get('local-owner', after.id), null);
    assert.equal(active.get('local-owner', after.id).input.idea, 'After backup');
  } finally {
    recovered.close();
  }
});
