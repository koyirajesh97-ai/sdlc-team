const panel = document.querySelector('#project-planning');
const sprintTransitions = { planned: ['active', 'cancelled'], active: ['completed', 'cancelled'] };
const milestoneTransitions = { planned: ['reached', 'cancelled'] };
const stateLabels = {
  todo: 'To do', in_progress: 'In progress', blocked: 'Blocked', done: 'Done', cancelled: 'Cancelled',
  planned: 'Planned', active: 'Active', completed: 'Completed', reached: 'Reached',
};
const sprintFields = [
  ['name', 'Sprint name', 'text', 160],
  ['startsOn', 'Start date', 'date'],
  ['endsOn', 'End date', 'date'],
  ['goal', 'Sprint goal', 'textarea', 4000],
];
const milestoneFields = [
  ['title', 'Milestone title', 'text', 160],
  ['targetDate', 'Target date', 'date'],
  ['description', 'Description', 'textarea', 4000],
];

function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

function statusName(status) {
  return stateLabels[status] ?? status;
}

const feedback = node('p');
feedback.setAttribute('role', 'status');
feedback.tabIndex = -1;
const content = node('div');
let current;

class PlanningRequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(context, suffix, method = 'GET', body) {
  const { session, projectId, abort } = context;
  const headers = { authorization: `Bearer ${session.token}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/${suffix}`, {
    method,
    headers,
    cache: 'no-store',
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.any([abort.signal, session.abort.signal, AbortSignal.timeout(10_000)]),
  });
  const data = await response.json();
  if (!response.ok) throw new PlanningRequestError(response.status, data.error ?? 'The planning request failed.');
  return data;
}

function button(text) {
  const control = node('button', text);
  control.type = 'submit';
  control.className = 'secondary';
  return control;
}

function fieldLabel(title, control) {
  const label = node('label', title + ' ');
  label.append(control);
  return label;
}

function createForm(fields, action, onSubmit) {
  const form = node('form');
  for (const [name, label, type, length] of fields) {
    const control = node(type === 'textarea' ? 'textarea' : 'input');
    control.name = name;
    if (type === 'textarea') control.rows = 2;
    else control.type = type;
    if (length) control.maxLength = length;
    control.required = type !== 'textarea';
    form.append(fieldLabel(label, control));
  }
  const submit = button(action);
  form.append(submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    onSubmit(form, submit, Object.fromEntries(new FormData(form)));
  });
  return form;
}

async function mutate(context, submit, suffix, method, values, message, onSuccess) {
  if (context !== current || context.busy) return;
  context.busy = true;
  submit.disabled = true;
  feedback.textContent = 'Saving…';
  try {
    await request(context, suffix, method, values);
    if (context !== current) return;
    onSuccess?.();
    feedback.textContent = message;
    await load(context);
    if (context === current && !submit.isConnected) feedback.focus();
  } catch (error) {
    if (context !== current) return;
    if (error.status === 409) {
      try {
        await load(context);
      } catch {
        // Keep the server conflict visible if the refreshed records cannot be loaded.
      }
    }
    if (context === current) {
      feedback.textContent = error.message ?? 'Unable to save project planning.';
      if (!submit.isConnected) feedback.focus();
    }
  } finally {
    submit.disabled = false;
    context.busy = false;
  }
}

function statusForm(context, record, title, resource, transitions) {
  if (!transitions[record.status]?.length) return null;
  const form = node('form');
  form.className = 'form-row';
  const select = node('select');
  select.append(...[record.status, ...transitions[record.status]]
    .map((status) => new Option(statusName(status), status)));
  const submit = button('Save status');
  submit.disabled = true;
  select.addEventListener('change', () => { submit.disabled = select.value === record.status; });
  form.append(fieldLabel(`Status for ${title}`, select), submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (select.value === record.status) return;
    void mutate(context, submit, `${resource}/${record.id}`, 'PATCH',
      { revision: record.revision, status: select.value }, 'Status updated.');
  });
  return form;
}

function membershipForm(context, sprint, items) {
  if (!sprintTransitions[sprint.status]?.length || !items.length) return null;
  const editor = node('details');
  editor.append(node('summary', 'Edit sprint work'));
  const form = node('form');
  const group = node('fieldset');
  group.append(node('legend', `Work assigned to ${sprint.name}`));
  const itemIds = new Set(sprint.itemIds);
  const loadedIds = new Set(items.map(({ id }) => id));
  for (const item of items) {
    const control = node('input');
    control.type = 'checkbox';
    control.name = 'itemIds';
    control.value = item.id;
    control.checked = itemIds.has(item.id);
    const label = node('label');
    label.append(control, document.createTextNode(` ${item.title}`));
    group.append(label);
  }
  const submit = button('Save sprint work');
  form.append(group, submit);
  editor.append(form);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    // Retain assignments outside the loaded work-item list.
    const selected = [...sprint.itemIds.filter((id) => !loadedIds.has(id)), ...new FormData(form).getAll('itemIds')];
    void mutate(context, submit, `sprints/${sprint.id}`, 'PATCH',
      { revision: sprint.revision, itemIds: selected }, 'Sprint work updated.');
  });
  return editor;
}

function sprintCard(context, sprint, items, names) {
  const row = node('li');
  const knownItems = sprint.itemIds.map((id) => names.get(id)).filter(Boolean);
  row.append(node('strong', sprint.name), node('p',
    `${statusName(sprint.status)} · ${sprint.startsOn} to ${sprint.endsOn} · ${sprint.itemIds.length} work item${sprint.itemIds.length === 1 ? '' : 's'}`));
  if (sprint.goal) row.append(node('p', sprint.goal));
  if (knownItems.length) {
    const assignments = node('ul');
    assignments.append(...knownItems.map((title) => node('li', title)));
    row.append(assignments);
  }
  const status = statusForm(context, sprint, sprint.name, 'sprints', sprintTransitions);
  const membership = membershipForm(context, sprint, items);
  if (status) row.append(status);
  if (membership) row.append(membership);
  return row;
}

function milestoneCard(context, milestone) {
  const row = node('li');
  row.append(node('strong', milestone.title), node('p', `${statusName(milestone.status)} · ${milestone.targetDate}`));
  if (milestone.description) row.append(node('p', milestone.description));
  const status = statusForm(context, milestone, milestone.title, 'milestones', milestoneTransitions);
  if (status) row.append(status);
  return row;
}

function itemBoard(items, sprints) {
  const board = node('div');
  board.append(node('h4', 'Project work board'));
  if (!items.length) {
    board.append(node('p', 'No project work items.'));
    return board;
  }
  const sprintNames = new Map();
  for (const { name, itemIds } of sprints) {
    for (const id of itemIds) {
      const names = sprintNames.get(id) ?? [];
      names.push(name);
      sprintNames.set(id, names);
    }
  }
  const grouped = new Map();
  for (const item of items) {
    if (!grouped.has(item.state)) grouped.set(item.state, []);
    grouped.get(item.state).push(item);
  }
  const columns = node('div');
  columns.className = 'planning-columns';
  for (const [state, group] of grouped) {
    const column = node('div');
    column.className = 'planning-column';
    const list = node('ul');
    column.append(node('h5', `${statusName(state)} (${group.length})`), list);
    for (const item of group) {
      const row = node('li');
      row.append(node('strong', item.title), node('span',
        ` · ${item.kind} · ${sprintNames.get(item.id)?.join(', ') ?? 'No sprint'}`));
      list.append(row);
    }
    columns.append(column);
  }
  board.append(columns);
  return board;
}

function setup(context) {
  const sprintHeading = node('h4', 'Sprints');
  const milestoneHeading = node('h4', 'Milestones');
  context.sprintList = node('ul');
  context.milestoneList = node('ul');
  context.board = node('div');
  const sprintForm = createForm(sprintFields, 'Create sprint', (form, submit, values) => {
    void mutate(context, submit, 'sprints', 'POST', values, 'Sprint created.', () => form.reset());
  });
  const milestoneForm = createForm(milestoneFields, 'Create milestone', (form, submit, values) => {
    void mutate(context, submit, 'milestones', 'POST', values, 'Milestone created.', () => form.reset());
  });
  content.replaceChildren(sprintHeading, sprintForm, context.sprintList,
    milestoneHeading, milestoneForm, context.milestoneList, context.board);
}

async function load(context) {
  const revision = ++context.revision;
  const [{ sprints }, { milestones }, { items }] = await Promise.all([
    request(context, 'sprints'), request(context, 'milestones'), request(context, 'work-items'),
  ]);
  if (context !== current || revision !== context.revision) return;
  const names = new Map(items.map(({ id, title }) => [id, title]));
  context.sprintList.replaceChildren(...(sprints.length
    ? sprints.map((sprint) => sprintCard(context, sprint, items, names))
    : [node('li', 'No sprints.')]));
  context.milestoneList.replaceChildren(...(milestones.length
    ? milestones.map((milestone) => milestoneCard(context, milestone))
    : [node('li', 'No milestones.')]));
  context.board.replaceChildren(itemBoard(items, sprints));
}

function refresh() {
  const context = current;
  if (!context || !panel.open || context.busy) return;
  feedback.textContent = 'Loading project planning…';
  void load(context).then(() => {
    if (context === current && !context.busy) feedback.textContent = '';
  }).catch(() => {
    if (context === current && !context.busy) feedback.textContent = 'Unable to load project planning. Reopen this section to retry.';
  });
}

panel.append(feedback, content);
panel.addEventListener('toggle', refresh);
document.addEventListener('sdlc-project-work-changed', refresh);

export function setPlanningProject(session, projectId) {
  if (current?.session === session && current?.projectId === projectId) return;
  current?.abort.abort();
  current = undefined;
  panel.hidden = !session || !projectId;
  feedback.textContent = '';
  content.replaceChildren();
  if (panel.hidden) return;
  current = { session, projectId, abort: new AbortController(), revision: 0, busy: false };
  setup(current);
  refresh();
}
