import { WorktreeError, WorktreeManager } from './worktree.mjs';

async function main() {
  const [command, taskId, revision, ...extra] = process.argv.slice(2);
  const creating = command === 'create' && Boolean(revision);
  const removing = command === 'remove' && !revision;
  if (extra.length || !taskId || (!creating && !removing)) {
    throw new TypeError('Usage: node platform/task-worktree.mjs create <task-uuid> <commit-sha> | remove <task-uuid>');
  }
  const worktrees = new WorktreeManager({
    repository: process.env.SDLC_TRUSTED_REPOSITORY,
    workspaceRoot: process.env.SDLC_WORKTREE_ROOT,
  });
  const result = creating
    ? await worktrees.provision({ taskId, revision })
    : await worktrees.remove(taskId);
  console.log(JSON.stringify(result));
}

main().catch((error) => {
  const visible = error instanceof TypeError || error instanceof WorktreeError;
  console.error(visible ? error.message : 'The local worktree operation could not be completed.');
  process.exitCode = 1;
});
