import { readFile } from 'node:fs/promises';

const tracker = new URL('../docs/implementation/tasks.json', import.meta.url);

export async function readImplementationBacklog() {
  const { epics, tasks } = JSON.parse(await readFile(tracker, 'utf8'));
  return {
    epics,
    tasks: tasks.map(({ id, epicId, title, description, status, priority, blockers }) => ({
      id, epicId, title, description, status, priority, blockers,
    })),
  };
}
