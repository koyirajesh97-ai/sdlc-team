import { connectBacklog, disconnectBacklog } from './backlog.js';

const access = document.querySelector('#access');
const accessForm = document.querySelector('#access-form');
const tokenInput = document.querySelector('#token');
const workspace = document.querySelector('#workspace');
const ideaForm = document.querySelector('#idea-form');
const ideaInput = document.querySelector('#idea');
const disconnect = document.querySelector('#disconnect');
const feedback = document.querySelector('#feedback');
const taskList = document.querySelector('#tasks');
const plan = document.querySelector('#plan');
let session;
let selectedId;
let pending;
let tasks = [];
let refreshTimer;
let controlInFlight = false;
let taskRevision = 0;
let revision = 0;

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(connection, path, options = {}) {
  const response = await fetch(`/api/intakes${path}`, {
    ...options,
    headers: { authorization: `Bearer ${connection.token}`, ...options.headers },
    signal: AbortSignal.any([connection.abort.signal, AbortSignal.timeout(10_000)]),
    cache: 'no-store',
  });
  const data = await response.json();
  if (!response.ok) throw new ApiError(response.status, data.error ?? 'The request failed.');
  return data;
}

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function list(values) {
  const node = element('ul');
  node.append(...values.map((value) => element('li', value)));
  return node;
}

async function applyControl(task, action, controls) {
  const connection = session;
  if (!connection || controlInFlight) return;
  controlInFlight = true;
  taskRevision += 1;
  for (const button of controls.querySelectorAll('button')) button.disabled = true;
  try {
    const { task: updated } = await request(connection, `/${task.id}/${action}`, { method: 'POST' });
    if (session !== connection) return;
    tasks = tasks.map((item) => item.id === updated.id ? updated : item);
    feedback.textContent = {
      pause: 'Intake paused.',
      resume: 'Intake returned to the queue.',
      cancel: 'Intake cancelled.',
    }[action];
  } catch (error) {
    if (session !== connection) return;
    feedback.textContent = error instanceof ApiError ? error.message : 'Unable to update the intake.';
  } finally {
    if (session === connection) {
      controlInFlight = false;
      taskRevision += 1;
      const restoreFocus = plan.contains(document.activeElement) || document.activeElement === document.body;
      render();
      if (restoreFocus) {
        const focusTarget = plan.querySelector(`[data-intake-action="${action}"]`)
          ?? plan.querySelector('[data-intake-action]')
          ?? taskList.querySelector('[aria-pressed="true"]');
        focusTarget?.focus();
      }
    }
  }
}

function renderControls(task) {
  const actions = { queued: ['pause', 'cancel'], paused: ['resume', 'cancel'], running: ['cancel'] }[task.status];
  if (!actions) return null;
  const controls = element('div', undefined, 'form-row intake-controls');
  for (const action of actions) {
    const label = action.charAt(0).toUpperCase() + action.slice(1);
    const button = element('button', `${label} intake`, 'secondary');
    button.type = 'button';
    button.dataset.intakeAction = action;
    button.disabled = controlInFlight;
    button.addEventListener('click', () => applyControl(task, action, controls));
    controls.append(button);
  }
  return controls;
}

function renderPlan(task) {
  plan.replaceChildren();
  if (!task) {
    plan.append(element('p', 'Submit an idea to generate a product plan.', 'muted'));
    return;
  }
  const label = task.status.charAt(0).toUpperCase() + task.status.slice(1);
  plan.append(element('p', task.input.idea), element('p', `${label} · Attempt ${task.attempt} of ${task.maxAttempts}`, 'muted'));
  if (task.error) plan.append(element('p', task.error));
  const controls = renderControls(task);
  if (controls) plan.append(controls);
  if (!task.output) return;
  const { vision, requirements, backlog, openQuestions } = task.output;
  const items = element('ol');
  for (const story of backlog) {
    const item = element('li');
    item.append(element('h4', story.title), element('p', story.description), list(story.acceptanceCriteria));
    items.append(item);
  }
  plan.append(element('h3', 'Vision'), element('p', vision), element('h3', 'Requirements'),
    list(requirements), element('h3', 'Prioritized backlog'), items);
  if (openQuestions.length) plan.append(element('h3', 'Open questions'), list(openQuestions));
}

function render() {
  const activeElementId = document.activeElement?.dataset.taskId;
  const focusedAction = document.activeElement?.dataset.intakeAction;
  selectedId = tasks.find((task) => task.id === selectedId)?.id ?? tasks[0]?.id;
  const children = tasks.map((task) => {
    const row = element('li');
    const button = element('button', undefined, 'task');
    button.type = 'button';
    button.dataset.taskId = task.id;
    button.setAttribute('aria-pressed', String(task.id === selectedId));
    button.append(element('span', task.input.idea, 'task-title'), element('span', task.status, 'task-status'));
    button.addEventListener('click', () => {
      selectedId = task.id;
      render();
    });
    row.append(button);
    return row;
  });
  taskList.replaceChildren(...children);
  if (!tasks.length) taskList.append(element('li', 'No ideas submitted.', 'muted'));
  if (activeElementId) children.find((row) => row.firstChild.dataset.taskId === activeElementId)?.firstChild.focus();
  renderPlan(tasks.find((task) => task.id === selectedId));
  if (focusedAction) {
    const focusTarget = plan.querySelector(`[data-intake-action="${focusedAction}"]`)
      ?? taskList.querySelector('[aria-pressed="true"]');
    focusTarget?.focus();
  }
}

function closeSession() {
  session?.abort.abort();
  disconnectBacklog();
  session = undefined;
  clearTimeout(refreshTimer);
  selectedId = undefined;
  pending = undefined;
  controlInFlight = false;
  tasks = [];
  taskList.replaceChildren();
  plan.replaceChildren();
  ideaInput.value = '';
  ideaInput.readOnly = false;
  for (const form of [accessForm, ideaForm]) form.querySelector('button').disabled = false;
  workspace.hidden = true;
  access.hidden = false;
  tokenInput.focus();
}

async function refresh(connection) {
  const requestedRevision = revision;
  try {
    const data = await request(connection, '');
    if (session !== connection) return;
    if (revision === requestedRevision && JSON.stringify(tasks) !== JSON.stringify(data.tasks)) {
      tasks = data.tasks;
      render();
    }
    if (feedback.dataset.offline) {
      delete feedback.dataset.offline;
      feedback.textContent = 'Connection restored.';
    }
  } catch (error) {
    if (session !== connection) return;
    if (error instanceof ApiError && error.status === 401) {
      closeSession();
      feedback.textContent = error.message;
      return;
    }
    feedback.dataset.offline = 'true';
    feedback.textContent = 'Unable to refresh the intake queue. Retrying automatically.';
  }
  if (session === connection) refreshTimer = setTimeout(() => refresh(connection), 2000);
}

accessForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const connection = { token: tokenInput.value.trim(), abort: new AbortController() };
  const button = accessForm.querySelector('button');
  button.disabled = true;
  feedback.textContent = 'Connecting…';
  try {
    const data = await request(connection, '');
    session = connection;
    tasks = data.tasks;
    tokenInput.value = '';
    access.hidden = true;
    workspace.hidden = false;
    connectBacklog(connection);
    feedback.textContent = '';
    delete feedback.dataset.offline;
    render();
    ideaInput.focus();
    refreshTimer = setTimeout(() => refresh(connection), 2000);
  } catch (error) {
    feedback.textContent = error instanceof ApiError ? error.message : 'Unable to connect to the intake server.';
    tokenInput.focus();
  } finally {
    button.disabled = false;
  }
});

ideaForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const connection = session;
  const idea = ideaInput.value.trim();
  if (!idea || !connection) return;
  if (pending?.idea !== idea) pending = { idea, key: crypto.randomUUID() };
  const button = ideaForm.querySelector('button');
  button.disabled = true;
  ideaInput.readOnly = true;
  try {
    const { task } = await request(connection, '', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': pending.key },
      body: JSON.stringify({ idea }),
    });
    if (session !== connection) return;
    pending = undefined;
    revision += 1;
    selectedId = task.id;
    if (!tasks.some((item) => item.id === task.id)) tasks = [task, ...tasks];
    render();
    ideaInput.value = '';
    feedback.textContent = 'Idea queued for planning.';
  } catch (error) {
    if (session !== connection) return;
    feedback.textContent = error instanceof ApiError ? error.message : 'Submission was interrupted. Resubmit to check whether it was queued.';
  } finally {
    if (session === connection) {
      button.disabled = false;
      ideaInput.readOnly = false;
    }
  }
});

disconnect.addEventListener('click', () => {
  closeSession();
  feedback.textContent = 'Disconnected.';
});
