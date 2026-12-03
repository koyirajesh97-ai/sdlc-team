const dashboard = document.querySelector('#implementation-backlog');
const summary = document.querySelector('#implementation-summary');
const list = document.querySelector('#implementation-tasks');
const filters = document.querySelector('#implementation-filters');
const search = document.querySelector('#implementation-search');
const state = document.querySelector('#implementation-state');
const matchCount = document.querySelector('#implementation-match-count');
const reload = document.querySelector('#implementation-reload');
let activeConnection;
let backlog;
let loading = false;

function node(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function statusLabel(status) {
  return status.toLowerCase().replaceAll('_', ' ').replace(/^./, (letter) => letter.toUpperCase());
}

function render() {
  if (!backlog) return;
  const matches = search.value.trim().toLowerCase();
  const epics = new Map(backlog.epics.map(({ id, title }) => [id, title]));
  const tasks = backlog.tasks.filter((task) => {
    if (state.value && task.status !== state.value) return false;
    return `${task.id} ${task.title} ${task.description} ${epics.get(task.epicId)}`.toLowerCase().includes(matches);
  });

  const rows = tasks.map((task) => {
    const row = document.createElement('li');
    const details = document.createElement('details');
    const heading = node('summary', `${task.id} · ${task.title} · ${statusLabel(task.status)}`);
    details.append(heading, node('p', `${epics.get(task.epicId)} · ${task.priority}`), node('p', task.description));
    if (task.blockers.length) {
      const blockers = document.createElement('ul');
      blockers.append(...task.blockers.map((blocker) => node('li', blocker)));
      details.append(node('p', 'Blockers'), blockers);
    }
    row.append(details);
    return row;
  });

  list.replaceChildren(...rows);
  matchCount.textContent = tasks.length === 0
    ? 'No tasks match these filters.'
    : `Showing ${tasks.length} of ${backlog.tasks.length} tasks.`;
}

async function load() {
  const connection = activeConnection;
  if (!connection || loading) return;
  loading = true;
  reload.disabled = true;
  summary.textContent = 'Loading implementation backlog…';
  try {
    const response = await fetch('/api/implementation-backlog', {
      headers: { authorization: `Bearer ${connection.token}` },
      signal: AbortSignal.any([connection.abort.signal, AbortSignal.timeout(10_000)]),
    });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (activeConnection !== connection) return;
    backlog = data;
    const counts = new Map();
    for (const task of backlog.tasks) counts.set(task.status, (counts.get(task.status) ?? 0) + 1);
    state.replaceChildren(new Option('All states', ''),
      ...Array.from(counts, ([status, count]) => new Option(`${statusLabel(status)} · ${count}`, status)));
    summary.textContent = `${counts.get('DONE') ?? 0} of ${backlog.tasks.length} tasks done · ${counts.get('VERIFIED') ?? 0} verified · ${backlog.epics.length} epics`;
    filters.hidden = false;
    render();
  } catch {
    if (activeConnection !== connection) return;
    summary.textContent = backlog ? 'Refresh failed. Showing the last loaded backlog.' : 'Unable to load the implementation backlog.';
  } finally {
    if (activeConnection === connection) {
      reload.disabled = false;
      loading = false;
    }
  }
}

export function connectBacklog(connection) {
  activeConnection = connection;
  if (dashboard.open) void load();
}

export function disconnectBacklog() {
  activeConnection = undefined;
  backlog = undefined;
  loading = false;
  reload.disabled = false;
  filters.hidden = true;
  list.replaceChildren();
  search.value = '';
  matchCount.textContent = '';
  summary.textContent = '';
}

dashboard.addEventListener('toggle', () => {
  if (dashboard.open && !backlog) void load();
});
reload.addEventListener('click', load);
search.addEventListener('input', render);
state.addEventListener('change', render);
