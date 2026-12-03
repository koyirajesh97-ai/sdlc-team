import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('./verify-revision.mjs', import.meta.url));
const revision = 'a'.repeat(40);
const token = 'private-test-read-token';
const policy = {
  owner: 'owner',
  repository: 'repo',
  repositoryId: 1,
  workflowId: 2,
  workflowPath: '.github/workflows/verify.yml',
  workflowBlobSha: 'b'.repeat(40),
  requiredJobs: ['platform'],
};

function run(args, flags = []) {
  const result = spawnSync(process.execPath, [...flags, entry, ...args], {
    encoding: 'utf8',
    env: { ...process.env, SDLC_GITHUB_READ_TOKEN: token },
  });
  assert.ifError(result.error);
  return result;
}

function fixture(t, name, content) {
  const directory = mkdtempSync(join(tmpdir(), 'sdlc-verify-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, name);
  writeFileSync(path, content, { mode: 0o600 });
  return path;
}

test('CLI help succeeds and invalid, duplicate and unsafe arguments close the gate', () => {
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--policy FILE/);
  assert.equal(run([]).status, 2);
  for (const invalidRun of ['0', '1e3', '9007199254740993']) {
    const result = run(['--policy', 'unused', '--revision', revision, '--run', invalidRun]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /positive numeric workflow run ID/);
  }
  assert.equal(run(['--policy', 'unused', '--revision', revision, '--run', '42', '--run', '43']).status, 2);
});

test('unreadable, malformed, oversized and incomplete policies fail without printing raw input', t => {
  const badFiles = [
    fixture(t, 'bad.json', token),
    fixture(t, 'large.json', ' '.repeat(65_537)),
    fixture(t, 'incomplete.json', JSON.stringify({ unexpected: token })),
  ];
  for (const path of badFiles) {
    const result = run(['--policy', path, '--revision', revision, '--run', '42']);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.ok(!result.stderr.includes(token));
  }
});

test('GitHub transport failures close the gate and redact the token', t => {
  const path = fixture(t, 'policy.json', JSON.stringify(policy));
  const preload = fixture(t, 'transport.mjs', `
    globalThis.fetch = async (_url, { headers }) => {
      throw new Error(headers.Authorization);
    };
  `);
  const result = run(['--policy', path, '--revision', revision, '--run', '42'], ['--import', preload]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim(), 'GitHub evidence is unavailable.');
});
