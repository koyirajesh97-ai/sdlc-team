import { readFile, writeFile } from 'node:fs/promises';

const directory = new URL('../docs/implementation/', import.meta.url);
const statuses = [
  'TODO', 'READY', 'IN_PROGRESS', 'DEVELOPER_TESTING', 'REVIEW', 'QA_TESTING',
  'UAT', 'BLOCKED', 'FAILED', 'VERIFIED', 'DONE',
];
const listFields = [
  'dependencies', 'acceptanceCriteria', 'changedFiles', 'testRequirements',
  'actualTestResults', 'evidenceReferences', 'blockers',
];
const requiredStrings = ['title', 'description', 'assignedRole', 'branch'];
const baselineId = number => `SDLC-${String(number).padStart(3, '0')}`;
const epicId = number => `E${String(number).padStart(2, '0')}`;

function validate({ schemaVersion, epics, tasks }) {
  if (schemaVersion !== 1 || !Array.isArray(epics) || !Array.isArray(tasks)) {
    throw new Error('Expected schema version 1 with epics and tasks arrays');
  }

  const epicIds = new Set(epics.map(epic => epic.id));
  if (epicIds.size !== 32 || epics.length !== 32) {
    throw new Error('Expected exactly 32 unique epics');
  }
  for (let number = 1; number <= 32; number++) {
    const id = epicId(number);
    if (!epics.some(epic => epic.id === id && epic.title?.trim())) {
      throw new Error(`Missing epic ${id} or its title`);
    }
  }

  const byId = new Map(tasks.map(task => [task.id, task]));
  if (byId.size !== tasks.length) throw new Error('Duplicate task IDs');

  for (let number = 1; number <= 160; number++) {
    const id = baselineId(number);
    const expectedEpic = epicId(Math.ceil(number / 5));
    if (byId.get(id)?.epicId !== expectedEpic) {
      throw new Error(`Expected ${id} under ${expectedEpic}`);
    }
  }

  for (const task of tasks) {
    const { id, status, priority, assignedAgent, commitSha, retryCount, lastUpdate } = task;
    const [parentId, suffix] = id.split('.');
    if (!/^SDLC-\d{3}(\.\d+)?$/.test(id) || !epicIds.has(task.epicId)
      || Number(parentId.slice(5)) < 1 || Number(parentId.slice(5)) > 160
      || (suffix && byId.get(parentId)?.epicId !== task.epicId)) {
      throw new Error(`Invalid task identity or parent for ${id}`);
    }
    for (const field of requiredStrings) {
      if (typeof task[field] !== 'string' || !task[field].trim()) {
        throw new Error(`${id} requires a value for ${field}`);
      }
    }
    for (const field of listFields) {
      if (!Array.isArray(task[field])
        || task[field].some(value => typeof value !== 'string' || !value.trim())) {
        throw new Error(`${id} requires a string array for ${field}`);
      }
    }
    if (!statuses.includes(status) || !['P0', 'P1', 'P2', 'P3'].includes(priority)
      || !Number.isSafeInteger(retryCount) || retryCount < 0
      || !/^\d{4}-\d{2}-\d{2}$/.test(lastUpdate)
      || Number.isNaN(Date.parse(lastUpdate))
      || new Date(lastUpdate).toISOString().slice(0, 10) !== lastUpdate
      || (assignedAgent !== null && (typeof assignedAgent !== 'string' || !assignedAgent.trim()))
      || (commitSha !== null && !/^[a-f0-9]{40}$/.test(commitSha))
      || !task.acceptanceCriteria.length || !task.testRequirements.length) {
      throw new Error(`Invalid tracking fields for ${id}`);
    }
    if (status === 'BLOCKED' && !task.blockers.length) {
      throw new Error(`Record a blocker for ${id}`);
    }
    if (['VERIFIED', 'DONE'].includes(status)
      && (!task.actualTestResults.length || !task.evidenceReferences.length || task.blockers.length)) {
      throw new Error(`Record successful verification and clear blockers for ${id}`);
    }
    if (status === 'DONE' && !commitSha) throw new Error(`Record the commit for ${id}`);
    if (new Set(task.dependencies).size !== task.dependencies.length) {
      throw new Error(`Duplicate dependencies for ${id}`);
    }
  }

  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (!byId.has(id)) throw new Error(`Unknown dependency ${id}`);
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new Error(`Dependency cycle at ${id}`);
    visiting.add(id);
    byId.get(id).dependencies.forEach(visit);
    visiting.delete(id);
    visited.add(id);
  }
  tasks.forEach(task => visit(task.id));
}

const cell = value => String(value).replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');
const row = (...cells) => `| ${cells.map(cell).join(' | ')} |`;
const generated = '<!-- Generated from tasks.json by scripts/implementation-tracker.mjs. -->';
const { epics, tasks, schemaVersion } = JSON.parse(await readFile(new URL('tasks.json', directory), 'utf8'));
validate({ epics, tasks, schemaVersion });

const tasksDocument = [
  '# SDLC 5.0 implementation tasks',
  '',
  generated,
  '',
  'Edit [tasks.json](tasks.json) to update task state, acceptance criteria, evidence and blockers.',
  'Run `node scripts/implementation-tracker.mjs` from the repository root to regenerate this page and [PROGRESS.md](PROGRESS.md).',
  '',
  ...epics.flatMap(epic => [
    `## ${epic.id} — ${epic.title}`,
    '',
    '| ID | Title | State | Priority | Role | Dependencies |',
    '| --- | --- | --- | --- | --- | --- |',
    ...tasks.filter(task => task.epicId === epic.id).map(task =>
      row(task.id, task.title, task.status, task.priority, task.assignedRole, task.dependencies.join(', ') || '—')),
    '',
  ]),
].join('\n');

const tally = Object.fromEntries(statuses.map(status => [status, 0]));
tasks.forEach(task => tally[task.status]++);
const openTasks = tasks.filter(task => !['TODO', 'DONE', 'VERIFIED'].includes(task.status));
const progressDocument = [
  '# SDLC 5.0 implementation progress',
  '',
  generated,
  '',
  `${tally.DONE} of ${tasks.length} tasks are done. ${tally.VERIFIED} additional tasks have recorded verification.`,
  '',
  '| State | Count |',
  '| --- | ---: |',
  ...statuses.map(status => row(status, tally[status])),
  '',
  '## Active work',
  '',
  ...(openTasks.length ? [
    '| ID | Title | State | Last update | Blockers |',
    '| --- | --- | --- | --- | --- |',
    ...openTasks.map(task =>
      row(task.id, task.title, task.status, task.lastUpdate, task.blockers.join(', ') || '—')),
  ] : ['No active work recorded.']),
  '',
  'See [TASKS.md](TASKS.md) for the full backlog.',
  '',
].join('\n');

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== '--check')) {
  throw new Error('Usage: node scripts/implementation-tracker.mjs [--check]');
}
for (const [file, content] of [['TASKS.md', tasksDocument], ['PROGRESS.md', progressDocument]]) {
  const target = new URL(file, directory);
  if (args[0] === '--check') {
    const current = await readFile(target, 'utf8');
    if (current !== content) {
      throw new Error(`${file} is out of date. Run node scripts/implementation-tracker.mjs`);
    }
  } else {
    await writeFile(target, content, 'utf8');
  }
}
console.log(`Validated ${tasks.length} tasks across ${epics.length} epics.`);
