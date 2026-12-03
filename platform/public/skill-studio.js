const panel = document.querySelector('#skill-studio');
const form = document.querySelector('#skill-form');
const idField = document.querySelector('#skill-id');
const content = document.querySelector('#skill-content');
const preview = document.querySelector('#skill-preview');
const status = document.querySelector('#skill-status');
const rows = document.querySelector('#skill-versions');

let connection;
let catalog = [];
let generation = 0;
let busy = false;

function node(tag, value) {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}

async function request(current, suffix, body) {
  const response = await fetch('/api/skills' + suffix, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${current.token}`, 'content-type': 'application/json' },
    signal: AbortSignal.any([current.abort.signal, AbortSignal.timeout(10_000)]),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'The skill request failed.');
  return data;
}

function renderPreview() {
  preview.textContent = content.value;
}

async function mutate(button, operation) {
  const current = connection;
  if (!current || busy) return;
  busy = true;
  button.disabled = true;
  try {
    const message = await operation(current);
    if (current !== connection) return;
    await load();
    if (current === connection) {
      status.textContent = message;
      document.dispatchEvent(new Event('sdlc-skills-changed'));
    }
  } catch (error) {
    if (current === connection) status.textContent = error.message;
  } finally {
    button.disabled = false;
    if (current === connection) busy = false;
  }
}

function action(label, operation) {
  const button = node('button', label);
  button.type = 'button';
  button.className = 'secondary';
  button.addEventListener('click', () => mutate(button, operation));
  return button;
}

function renderSkill(skill) {
  const row = document.createElement('li');
  const path = '/' + encodeURIComponent(skill.id);
  const version = skill.latestVersion;
  row.append(node('strong', skill.id), node('p', `Latest version ${version} · ${skill.activeVersion ? `Published version ${skill.activeVersion}` : 'Unpublished'}`));
  const controls = document.createElement('div');
  controls.className = 'form-row';
  controls.append(action('Edit latest skill', async (current) => {
    const data = await request(current, `${path}/versions/${version}`);
    if (current === connection) {
      idField.value = skill.id;
      content.value = data.version.content;
      renderPreview();
      content.focus();
    }
    return 'Loaded the latest skill version.';
  }));
  if (!skill.latestPublished) {
    controls.append(action('Validate skill draft', async (current) => {
      const { skill: evaluated } = await request(current, `${path}/evaluate`, { revision: skill.revision, version });
      return evaluated.evaluation.passed ? 'Skill draft passed static validation.'
        : `Skill validation failed. ${evaluated.evaluation.errors.join(' ')}`;
    }), action('Publish skill draft', async (current) => {
      await request(current, `${path}/publish`, { revision: skill.revision, version });
      return 'Skill version published.';
    }));
  }
  row.append(controls);
  if (skill.activeVersion && version > 1) {
    const history = document.createElement('details');
    const versions = document.createElement('div');
    history.append(node('summary', 'Skill publication history'), versions);
    history.addEventListener('toggle', async () => {
      const current = connection;
      if (!history.open || !current) return;
      try {
        const result = await request(current, `${path}/history`);
        if (current !== connection || !history.isConnected) return;
        const previous = result.history.filter((event) => event.action === 'published' && event.version !== skill.activeVersion);
        versions.replaceChildren(...previous.map(({ version: target }) =>
          action(`Restore skill version ${target}`, async (active) => {
            await request(active, `${path}/rollback`, { revision: skill.revision, version: target });
            return `Restored skill version ${target}.`;
          })));
        if (!previous.length) versions.append(node('p', 'No other published versions.'));
      } catch {
        if (current === connection) versions.textContent = 'Unable to load skill history.';
      }
    });
    row.append(history);
  }
  return row;
}

async function load() {
  const current = connection;
  if (!current || !panel.open) return;
  const requested = ++generation;
  const data = await request(current, '');
  if (current !== connection || requested !== generation) return;
  catalog = data.skills;
  rows.replaceChildren(...catalog.map(renderSkill));
  if (!catalog.length) rows.append(node('li', 'No skill drafts.'));
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const id = idField.value.trim();
  const revision = catalog.find((skill) => skill.id === id)?.revision ?? 0;
  void mutate(form.querySelector('button'), async (current) => {
    await request(current, `/${encodeURIComponent(id)}/draft`, { revision, content: content.value });
    return 'Skill draft saved.';
  });
});
content.addEventListener('input', renderPreview);

function refresh() {
  const current = connection;
  void load().catch(() => { if (current === connection) status.textContent = 'Unable to load skill versions.'; });
}
panel.addEventListener('toggle', refresh);

export function connectSkills(current) {
  connection = current;
  refresh();
}

export function disconnectSkills() {
  connection = undefined;
  busy = false;
  catalog = [];
  generation++;
  form.reset();
  renderPreview();
  status.textContent = '';
  rows.replaceChildren();
}
