const panel = document.querySelector('#intake-operations');
const notices = document.querySelector('#operations-status');
const spending = document.querySelector('#operations-spending');
const incidentsList = document.querySelector('#operations-incidents');
let connection;
let revision = 0;
let rendered;

function money(micros) {
  return new Intl.NumberFormat(undefined, {
    style: 'currency', currency: 'USD', maximumFractionDigits: 6,
  }).format(micros / 1_000_000);
}

async function request(current, path, method = 'GET') {
  const response = await fetch(path, {
    method,
    headers: { authorization: `Bearer ${current.token}` },
    signal: AbortSignal.any([current.abort.signal, AbortSignal.timeout(10_000)]),
  });
  if (!response.ok) throw new Error('The operation could not be completed.');
  return response.json();
}

function text(tag, value) {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}

function renderIncidents(incidents) {
  const active = document.activeElement?.dataset.incidentAction;
  const rows = [];
  for (const incident of incidents) {
    const row = document.createElement('li');
    row.append(text('strong', incident.message));
    row.append(text('p', `${incident.status} · Intake ${incident.taskId} · Attempt ${incident.attempt}`));
    const action = { open: 'acknowledge', acknowledged: 'resolve' }[incident.status];
    if (action) {
      const button = text('button', action === 'acknowledge' ? 'Acknowledge' : 'Resolve');
      button.type = 'button';
      button.className = 'secondary';
      button.dataset.incidentAction = `${incident.id}:${action}`;
      button.addEventListener('click', () => updateIncident(incident.id, action, button));
      row.append(button);
    }
    rows.push(row);
  }
  incidentsList.replaceChildren(...rows);
  if (!rows.length) incidentsList.append(text('li', 'No intake incidents.'));
  if (active) {
    const buttons = Array.from(incidentsList.querySelectorAll('button'));
    const [id] = active.split(':');
    (buttons.find((button) => button.dataset.incidentAction.startsWith(id + ':'))
      ?? panel.querySelector('summary'))?.focus();
  }
}

async function updateIncident(id, action, button) {
  const current = connection;
  if (!current || button.disabled) return;
  button.disabled = true;
  revision++;
  try {
    await request(current, `/api/incidents/${encodeURIComponent(id)}/${action}`, 'POST');
    if (connection === current) await refreshOperations(current);
  } catch {
    if (connection === current) notices.textContent = 'Unable to update the incident.';
  } finally {
    button.disabled = false;
  }
}

export async function refreshOperations(current) {
  if (!current || connection !== current) return;
  const requestedRevision = ++revision;
  try {
    const [{ incidents, openCount: open }, { budget, usage }] = await Promise.all([
      request(current, '/api/incidents'),
      request(current, '/api/intake-budget'),
    ]);
    if (connection !== current || requestedRevision !== revision) return;
    notices.textContent = open ? `${open} incident${open === 1 ? '' : 's'} awaiting acknowledgement.` : 'No unacknowledged incidents.';
    const summary = budget ? `${money(budget.reservedMicros)} reserved of ${money(budget.capMicros)} estimated allowance.`
      : 'No estimated spending allowance configured.';
    const tokens = usage?.reportedRequests
      ? ` Provider-reported tokens: ${usage.inputTokens.toLocaleString()} input, ${usage.outputTokens.toLocaleString()} output.` : '';
    spending.textContent = summary + tokens;
    const encoded = JSON.stringify(incidents);
    if (encoded !== rendered) {
      rendered = encoded;
      renderIncidents(incidents);
    }
    panel.querySelector('summary').textContent = open ? `Intake operations (${open} open)` : 'Intake operations';
  } catch {
    if (connection === current && requestedRevision === revision) notices.textContent = 'Unable to refresh intake operations.';
  }
}

export function connectOperations(current) {
  connection = current;
  void refreshOperations(current);
}

export function disconnectOperations() {
  connection = undefined;
  rendered = undefined;
  spending.textContent = '';
  notices.textContent = '';
  incidentsList.replaceChildren();
  panel.querySelector('summary').textContent = 'Intake operations';
}

export function attemptHistory(current, taskId) {
  return request(current, `/api/intakes/${encodeURIComponent(taskId)}/attempts`);
}
