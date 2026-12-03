import { developerHandoff } from './developer-handoff.js';
const panel = document.querySelector('#project-work');
const form = document.querySelector('#work-item-form');
const status = document.querySelector('#work-item-status');
const list = document.querySelector('#project-work-items');

let connection;
let project;
let busy = false;
let revision = 0;
let parents = [];
const parentKinds = { epic: [], story: ['epic'], task: ['epic', 'story'], bug: ['epic', 'story', 'task'] };

function renderParents() {
  const parentSelect = form.elements.parentId;
  const selection = parentSelect.value;
  const allowed = parents.filter(({ kind }) => parentKinds[form.elements.kind.value].includes(kind));
  parentSelect.replaceChildren(new Option('No parent', ''),
    ...allowed.map(({ id, kind, title }) => new Option(`${kind} · ${title}`, id)));
  if (allowed.some(({ id }) => id === selection)) parentSelect.value = selection;
}

function node(tag, value) {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}

function humanize(value) {
  return value.replaceAll('_', ' ');
}

async function request(session, projectId, suffix = '', method = 'GET', body, timeout = 10_000) {
  const response = await fetch(`/api/projects/${projectId}/work-items${suffix}`, {
    method,
    headers: { authorization: `Bearer ${session.token}`, 'content-type': 'application/json' },
    signal: AbortSignal.any([session.abort.signal, AbortSignal.timeout(timeout)]),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'The work item request failed.');
  return data;
}

async function mutate(button, callback) {
  const session = connection;
  const projectId = project;
  if (!session || !projectId || busy) return;
  busy = true;
  button.disabled = true;
  try {
    const message = await callback(session, projectId);
    if (connection === session && project === projectId) {
      await load();
      if (connection === session && project === projectId) {
        status.textContent = message;
        document.dispatchEvent(new CustomEvent('sdlc-project-work-changed', { detail: { source: 'work-items' } }));
      }
    }
  } catch (error) {
    if (connection === session && project === projectId) status.textContent = error.message;
  } finally {
    button.disabled = false;
    if (connection === session) busy = false;
  }
}

function assignmentControls(item, assignees, assignedId) {
  const controls = document.createElement('div');
  controls.className = 'form-row';
  const select = document.createElement('select');
  select.setAttribute('aria-label', `Assignee for ${item.title}`);
  select.append(new Option('Unassigned', ''), ...assignees.map(({ id, name }) => new Option(name, id)));
  if (assignedId && !assignees.some(({ id }) => id === assignedId)) {
    const unavailable = new Option(`${item.assignedEmployeeName ?? 'Employee'} (unavailable)`, assignedId);
    unavailable.disabled = true;
    select.append(unavailable);
  }
  select.value = assignedId;

  const save = node('button', 'Save assignee');
  save.type = 'button';
  save.className = 'secondary';
  save.disabled = true;
  select.addEventListener('change', () => { save.disabled = select.value === assignedId; });
  save.addEventListener('click', () => mutate(save, async (session, projectId) => {
    await request(session, projectId, `/${item.id}`, 'PATCH', {
      revision: item.revision,
      assignedEmployeeId: select.value || null,
    });
    return 'Work item assignee updated.';
  }));
  controls.append(select, save);
  return controls;
}

function prerequisiteControls(item, items, names) {
  const dependencies = item.dependsOn ?? [];
  const panel = document.createElement('details');
  const candidates = items.filter(({ id }) => id !== item.id && !dependencies.includes(id));
  if (!dependencies.length && !candidates.length) return null;
  panel.append(node('summary', 'Prerequisites'));
  const prerequisites = document.createElement('ul');
  async function save(session, projectId, dependsOn) {
    await request(session, projectId, `/${item.id}`, 'PATCH', { revision: item.revision, dependsOn });
    return 'Prerequisites updated.';
  }

  for (const id of dependencies) {
    const name = names.get(id) ?? id;
    const row = node('li', name + ' ');
    const remove = node('button', 'Remove prerequisite');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.setAttribute('aria-label', `Remove prerequisite ${name}`);
    remove.addEventListener('click', () => mutate(remove,
      (session, projectId) => save(session, projectId, dependencies.filter((entry) => entry !== id))));
    row.append(remove);
    prerequisites.append(row);
  }
  if (dependencies.length) panel.append(prerequisites);
  if (candidates.length) {
    const row = document.createElement('div');
    row.className = 'form-row';
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Prerequisite for ${item.title}`);
    select.append(new Option('Choose a prerequisite', ''),
      ...candidates.map(({ id, title }) => new Option(title, id)));
    const add = node('button', 'Add prerequisite');
    add.type = 'button';
    add.className = 'secondary';
    add.disabled = true;
    select.addEventListener('change', () => { add.disabled = !select.value; });
    add.addEventListener('click', () => mutate(add,
      (session, projectId) => save(session, projectId, [...dependencies, select.value])));
    row.append(select, add);
    panel.append(row);
  }
  return panel;
}

function skillControls(item, activeSkills) {
  const pins = item.skillVersions ?? [];
  if (!pins.length && !activeSkills.length) return null;
  const panel = document.createElement('details');
  panel.append(node('summary', 'Pinned skills'));
  const list = document.createElement('ul');
  const available = new Map(activeSkills.map(({ id, version }) => [id, version]));
  async function save(session, projectId, skillVersions) {
    await request(session, projectId, `/${item.id}`, 'PATCH', { revision: item.revision, skillVersions });
    return 'Work item skill versions updated.';
  }

  for (const { id, version } of pins) {
    const label = `${id} · v${version}`;
    const row = node('li', available.get(id) === version ? label : label + ' (previous version)');
    const remove = node('button', 'Unpin');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.setAttribute('aria-label', `Unpin ${id}`);
    remove.addEventListener('click', () => mutate(remove,
      (session, projectId) => save(session, projectId, pins.filter((pin) => pin.id !== id))));
    row.append(remove);
    list.append(row);
  }
  if (pins.length) panel.append(list);

  const candidates = activeSkills.filter(({ id, version }) => !pins.some((pin) => pin.id === id && pin.version === version));
  if (candidates.length) {
    const controls = document.createElement('div');
    controls.className = 'form-row';
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Skill for ${item.title}`);
    select.append(new Option('Choose a published version', ''),
      ...candidates.map(({ id, version }) => new Option(`${id} · v${version}`, id)));
    const add = node('button', 'Pin skill version');
    add.type = 'button';
    add.className = 'secondary';
    add.disabled = true;
    select.addEventListener('change', () => { add.disabled = !select.value; });
    add.addEventListener('click', () => mutate(add, (session, projectId) => {
      const id = select.value;
      return save(session, projectId, [...pins.filter((pin) => pin.id !== id), { id, version: available.get(id) }]);
    }));
    controls.append(select, add);
    panel.append(controls);
  }
  return panel;
}

function render(items, transitions, assignees, activeSkills) {
  const names = new Map(items.map(({ id, title }) => [id, title]));
  parents = items;
  renderParents();
  list.replaceChildren(...items.map((item) => {
    const row = document.createElement('li');
    const context = [item.kind, item.priority + ' priority', humanize(item.state)];
    const assignedId = item.assignedEmployeeId ?? '';
    const assignedName = assignees.find(({ id }) => id === assignedId)?.name ?? item.assignedEmployeeName;
    context.push(assignedId ? `Assigned to ${assignedName ?? 'an unavailable employee'}` : 'Unassigned');
    if (item.parentId && names.has(item.parentId)) context.push(`Under ${names.get(item.parentId)}`);
    row.append(node('strong', item.title), node('p', context.join(' · ')));
    if (item.description) row.append(node('p', item.description));
    if (item.acceptanceCriteria.length) {
      const criteria = document.createElement('ul');
      criteria.append(...item.acceptanceCriteria.map((entry) => node('li', entry)));
      row.append(criteria);
    }
    const controls = document.createElement('div');
    controls.className = 'form-row';
    const select = document.createElement('select');
    select.setAttribute('aria-label', `State for ${item.title}`);
    select.append(...[item.state, ...transitions[item.state]].map((state) =>
      new Option(humanize(state), state, false, state === item.state)));
    const change = node('button', 'Save state');
    change.type = 'button';
    change.className = 'secondary';
    change.addEventListener('click', () => mutate(change, async (session, id) => {
      await request(session, id, `/${item.id}/state`, 'POST', { revision: item.revision, state: select.value });
      return 'Work item state updated.';
    }));
    controls.append(select, change);
    row.append(controls);
    if (assignees.length || assignedId) row.append(assignmentControls(item, assignees, assignedId));
    const prerequisites = prerequisiteControls(item, items, names);
    if (prerequisites) row.append(prerequisites);
    const pins = skillControls(item, activeSkills);
    if (pins) row.append(pins);
    const session = connection;
    const currentProject = project;
    if (item.kind !== 'epic') {
      row.append(developerHandoff(item, (suffix, method, body) =>
        request(session, currentProject, `/${item.id}${suffix}`, method, body, 75_000)));
    }
    return row;
  }));
  if (!items.length) list.append(node('li', 'No work items.'));
}

async function load() {
  const session = connection;
  const projectId = project;
  if (!session || !projectId || !panel.open) return;
  const requested = ++revision;
  const { items, transitions, assignees = [], activeSkills = [] } = await request(session, projectId);
  if (connection === session && project === projectId && revision === requested) render(items, transitions, assignees, activeSkills);
}

function refresh() {
  const session = connection;
  const projectId = project;
  void load().catch(() => {
    if (connection === session && project === projectId) status.textContent = 'Unable to load work items.';
  });
}

panel.addEventListener('toggle', refresh);
document.addEventListener('sdlc-skills-changed', refresh);
document.addEventListener('sdlc-project-work-changed', (event) => {
  if (event.detail?.source !== 'work-items') refresh();
});
form.elements.kind.addEventListener('change', renderParents);
form.addEventListener('submit', (event) => {
  event.preventDefault();
  const fields = Object.fromEntries(new FormData(form));
  const body = {
    title: fields.title, description: fields.description, kind: fields.kind, priority: fields.priority,
    acceptanceCriteria: fields.criteria.split('\n').map((line) => line.trim()).filter(Boolean),
  };
  if (fields.parentId) body.parentId = fields.parentId;
  void mutate(form.querySelector('button'), async (session, id) => {
    await request(session, id, '', 'POST', body);
    if (connection === session && project === id) form.reset();
    return 'Work item created.';
  });
});

export function setWorkProject(session, projectId) {
  if (session === connection && projectId === project) {
    refresh();
    return;
  }
  if (session !== connection) busy = false;
  connection = session;
  project = projectId;
  panel.hidden = !projectId;
  revision++;
  status.textContent = '';
  form.reset();
  parents = [];
  renderParents();
  list.replaceChildren();
  refresh();
}
