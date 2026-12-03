const panel = document.querySelector('#project-activity');
const list = document.querySelector('#project-activity-events');
const status = document.querySelector('#project-activity-status');
const older = document.querySelector('#project-activity-more');
const reload = document.querySelector('#project-activity-refresh');

let context;
let cursor;
let generation = 0;

async function load(append = false) {
  const current = context;
  if (!current || !panel.open) return;
  const requested = ++generation;
  const query = append && cursor ? '?' + new URLSearchParams({ cursor }) : '';
  try {
    const response = await fetch(`/api/projects/${current.projectId}/activity${query}`, {
      headers: { authorization: `Bearer ${current.session.token}` },
      signal: AbortSignal.any([current.session.abort.signal, AbortSignal.timeout(10_000)]),
    });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (current !== context || generation !== requested) return;
    if (!append) list.replaceChildren();
    cursor = data.nextCursor;
    older.hidden = !cursor;
    status.textContent = (append || data.events.length) ? '' : 'No project activity recorded.';
    for (const event of data.events) {
      const item = document.createElement('li');
      const label = event.type.replace(/[._-]/g, ' ');
      item.textContent = `${label} · Revision ${event.revision} · ${new Date(event.timestamp).toLocaleString()}`;
      list.append(item);
    }
  } catch {
    if (current === context && generation === requested) status.textContent = 'Unable to read project activity.';
  }
}

panel.addEventListener('toggle', () => load());
reload.addEventListener('click', () => load());
older.addEventListener('click', () => load(true));
document.addEventListener('sdlc-project-work-changed', () => load());

export function setActivityProject(session, projectId) {
  if (context?.session === session && context?.projectId === projectId) return;
  context = session && projectId ? { session, projectId } : null;
  panel.hidden = !context;
  generation++;
  cursor = null;
  older.hidden = true;
  list.replaceChildren();
  status.textContent = '';
  void load();
}
