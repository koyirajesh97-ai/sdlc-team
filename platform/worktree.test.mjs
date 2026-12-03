import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { WorktreeError, WorktreeManager } from './worktree.mjs';

const task = '12345678-0000-4000-8000-123456789abc';
const otherTask = '12345678-0000-4000-8000-123456789def';

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function setup(t) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'sdlc-worktrees-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const repository = join(directory, 'repository');
  const workspaceRoot = join(directory, 'tasks');
  mkdirSync(repository);
  mkdirSync(workspaceRoot);
  git(repository, 'init', '-b', 'main');
  git(repository, 'config', 'user.name', 'SDLC Test');
  git(repository, 'config', 'user.email', 'sdlc@example.test');
  git(repository, 'config', 'commit.gpgsign', 'false');
  const commit = text => {
    writeFileSync(join(repository, 'product.txt'), text);
    git(repository, 'add', 'product.txt');
    git(repository, 'commit', '-m', text);
    return git(repository, 'rev-parse', 'HEAD');
  };
  const first = commit('First revision');
  const second = commit('Second revision');
  const manager = new WorktreeManager({ repository, workspaceRoot });
  return { manager, repository, workspaceRoot, first, second };
}

test('parallel tasks start at exact revisions with independent branches', async t => {
  const { manager, repository, first, second } = setup(t);
  const [one, two] = await Promise.all([
    manager.provision({ taskId: task, revision: first }),
    manager.provision({ taskId: otherTask, revision: second }),
  ]);
  assert.notEqual(one.path, two.path);
  assert.equal(one.branch, `sdlc-task/${task}`);
  assert.equal(one.revision, first);
  assert.equal(git(one.path, 'rev-parse', 'HEAD'), first);
  assert.equal(git(two.path, 'rev-parse', 'HEAD'), second);
  assert.equal(readFileSync(join(one.path, 'product.txt'), 'utf8'), 'First revision');
  assert.equal(readFileSync(join(two.path, 'product.txt'), 'utf8'), 'Second revision');
  assert.equal(git(repository, 'branch', '--show-current'), 'main');
  assert.equal(git(repository, 'status', '--porcelain'), '');
});

test('cleanup refuses dirty worktrees and keeps the task branch after clean removal', async t => {
  const { manager, repository, workspaceRoot, first } = setup(t);
  const { path, branch } = await manager.provision({ taskId: task, revision: first });
  const work = join(path, 'owner-notes.txt');
  writeFileSync(work, 'keep');
  await assert.rejects(() => manager.remove(task), /Preserve or commit any local changes/);
  assert.equal(readFileSync(work, 'utf8'), 'keep');
  rmSync(work);
  git(repository, 'config', 'core.excludesFile', join(workspaceRoot, 'exclude'));
  writeFileSync(join(workspaceRoot, 'exclude'), 'owner-notes.txt\n');
  writeFileSync(work, 'ignored but valuable');
  await assert.rejects(() => manager.remove(task), /Preserve or commit any local changes/);
  assert.equal(readFileSync(work, 'utf8'), 'ignored but valuable');
  rmSync(work);
  assert.deepEqual(await manager.remove(task), { path, branch });
  assert.equal(git(repository, 'rev-parse', branch), first);
});

test('workspace provisioning validates IDs and revisions and refuses symlink paths', async t => {
  const { manager, workspaceRoot, repository, first } = setup(t);
  await assert.rejects(() => manager.provision({ taskId: '../escape', revision: first }), TypeError);
  await assert.rejects(() => manager.provision({ taskId: task, revision: 'HEAD' }), TypeError);
  await assert.rejects(() => manager.provision({ taskId: task, revision: '0'.repeat(40) }), WorktreeError);
  git(repository, 'tag', '-a', 'object', '-m', 'Annotated object', first);
  const tag = git(repository, 'rev-parse', 'object');
  await assert.rejects(() => manager.provision({ taskId: task, revision: tag }), /identify a commit directly/);
  symlinkSync(repository, join(workspaceRoot, task));
  await assert.rejects(() => manager.provision({ taskId: task, revision: first }), /entry already exists/);
  await assert.rejects(() => manager.remove(task), /canonical directories/);
});

test('one task cannot overwrite its branch and configured filters fail closed', async t => {
  const { manager, repository, first } = setup(t);
  const results = await Promise.allSettled([
    manager.provision({ taskId: task, revision: first }),
    manager.provision({ taskId: task, revision: first }),
  ]);
  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.equal(results.filter(({ status }) => status === 'rejected').length, 1);
  git(repository, 'config', 'filter.test.smudge', 'false');
  await assert.rejects(() => manager.provision({ taskId: otherTask, revision: first }), /Git filters/);
  await assert.rejects(() => manager.remove(task), /Git filters/);
});
