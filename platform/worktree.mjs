import { execFile } from 'node:child_process';
import { lstat, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const taskIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const revisionPattern = /^[0-9a-f]{40}$/;

export class WorktreeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WorktreeError';
  }
}

async function git(directory, args, message, { allowNoMatch = false } = {}) {
  try {
    const { stdout } = await execute('git', [
      '--no-pager', '-C', directory,
      '-c', 'core.hooksPath=/dev/null',
      '-c', 'core.fsmonitor=false',
      '-c', 'submodule.recurse=false',
      '-c', 'protocol.allow=never',
      ...args,
    ], {
      env: {
        PATH: process.env.PATH,
        LC_ALL: 'C',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_ATTR_NOSYSTEM: '1',
        GIT_ALLOW_PROTOCOL: '',
        GIT_TERMINAL_PROMPT: '0',
      },
      encoding: 'utf8',
      timeout: 60_000,
      maxBuffer: 1024 * 1024,
    });
    return stdout.trim();
  } catch (error) {
    if (allowNoMatch && error.code === 1 && error.stdout === '' && error.stderr === '') return '';
    // Git diagnostics can include local paths, repository configuration or file names.
    throw new WorktreeError(message);
  }
}

function contains(parent, path) {
  const child = relative(parent, path);
  return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`));
}

async function rejectConfiguredFilters(directory) {
  const filters = await git(directory, ['config', '--name-only', '--get-regexp', '^filter\\..*\\.(process|smudge|clean)$'],
    'Cannot inspect repository filters', { allowNoMatch: true });
  if (filters) throw new WorktreeError('Repository-configured Git filters prevent this operation');
}

async function canonicalDirectory(path) {
  const directory = await realpath(path);
  if (directory !== path || !(await stat(directory)).isDirectory()) {
    throw new WorktreeError('Configure existing canonical directories for the repository and worktrees');
  }
  return directory;
}

/**
 * Local worktree provisioning for an explicitly trusted working repository and
 * an owner-controlled directory. Worktrees separate Git files and branches.
 * They share the host process, credential and network boundaries. Stop all
 * writers before calling remove so the cleanliness check cannot race writes.
 */
export class WorktreeManager {
  #repository;
  #workspaceRoot;

  constructor({ repository, workspaceRoot }) {
    if (typeof repository !== 'string' || !isAbsolute(repository) ||
        typeof workspaceRoot !== 'string' || !isAbsolute(workspaceRoot)) {
      throw new TypeError('Repository and workspace root must be absolute paths');
    }
    this.#repository = resolve(repository);
    this.#workspaceRoot = resolve(workspaceRoot);
  }

  async #context(taskId) {
    if (typeof taskId !== 'string' || !taskIdPattern.test(taskId)) {
      throw new TypeError('A canonical UUID task ID is required');
    }
    const repo = await canonicalDirectory(this.#repository);
    const root = await canonicalDirectory(this.#workspaceRoot);
    if (contains(repo, root) || contains(root, repo)) {
      throw new WorktreeError('The repository and workspace root must be separate directories');
    }
    const top = await git(repo, ['rev-parse', '--show-toplevel'], 'Cannot read the local repository');
    if (top !== repo) throw new WorktreeError('Configure the exact root of a local Git working repository');
    return { repo, path: join(root, taskId), branch: `sdlc-task/${taskId}` };
  }

  async provision({ taskId, revision }) {
    if (typeof revision !== 'string' || !revisionPattern.test(revision)) {
      throw new TypeError('A full lowercase commit SHA is required');
    }
    const { repo, path, branch } = await this.#context(taskId);
    const commit = await git(repo, ['rev-parse', '--verify', `${revision}^{commit}`],
      'The commit must exist in the local repository');
    if (commit !== revision) throw new WorktreeError('The requested revision must identify a commit directly');

    await rejectConfiguredFilters(repo);

    try {
      await lstat(path);
      throw new WorktreeError('A workspace entry already exists for this task');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    await git(repo, ['worktree', 'add', '-b', branch, '--', path, revision],
      'Cannot create the task worktree. Check whether the task branch or path already exists');
    return { path, branch, revision };
  }

  async remove(taskId) {
    const { repo, path, branch } = await this.#context(taskId);
    await canonicalDirectory(path);
    const actualBranch = await git(path, ['symbolic-ref', 'HEAD'], 'Cannot identify the task branch');
    if (actualBranch !== `refs/heads/${branch}`) throw new WorktreeError('The workspace is not on its task branch');

    await rejectConfiguredFilters(path);
    // Git's clean-removal check omits ignored entries. Check them explicitly.
    const changes = await git(path, [
      'status', '--porcelain=v1', '--untracked-files=all', '--ignored', '--ignore-submodules=none', '-z',
    ], 'Cannot verify that the task worktree is clean');
    if (changes) throw new WorktreeError('Cannot remove the task worktree. Preserve or commit any local changes first');

    await git(repo, ['worktree', 'remove', '--', path],
      'Cannot remove the task worktree. Preserve or commit any local changes first');
    return { path, branch };
  }
}
