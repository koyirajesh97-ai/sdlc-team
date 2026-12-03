function node(tag, value) {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}

async function ownerRequest(connection, path, body) {
  const response = await fetch(path, {
    signal: AbortSignal.any([connection.abort.signal, AbortSignal.timeout(10_000)]),
    headers: { authorization: `Bearer ${connection.token}`, 'content-type': 'application/json' },
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'The project request failed.');
  return data;
}

export function planProjectControl(connection, intakeId) {
  const panel = document.createElement('details');
  const label = node('label', 'Destination project');
  const destination = document.createElement('select');
  destination.id = 'plan-project-destination';
  label.htmlFor = destination.id;
  const button = node('button', 'Import stories');
  button.type = 'button';
  button.disabled = true;
  const status = node('p', '');
  status.setAttribute('role', 'status');
  panel.append(node('summary', 'Add plan backlog to project'), label, destination, status, button);

  panel.addEventListener('toggle', async () => {
    if (!panel.open) return;
    button.disabled = true;
    status.textContent = 'Loading projects…';
    try {
      const { projects } = await ownerRequest(connection, '/api/projects');
      if (!panel.isConnected) return;
      destination.replaceChildren(new Option('Choose a project', ''),
        ...projects.map(({ id, name }) => new Option(name, id)));
      status.textContent = projects.length ? '' : 'Create a project in Organization first.';
    } catch (error) {
      if (panel.isConnected) status.textContent = error.message;
    }
  });

  destination.addEventListener('change', () => { button.disabled = !destination.value; });
  button.addEventListener('click', async () => {
    if (!destination.value || button.disabled) return;
    button.disabled = true;
    destination.disabled = true;
    try {
      const path = `/api/projects/${encodeURIComponent(destination.value)}/work-items/import-intake`;
      const { storyIds } = await ownerRequest(connection, path, { intakeId });
      if (panel.isConnected) {
        status.textContent = `${storyIds.length} imported ${storyIds.length === 1 ? 'story is' : 'stories are'} in the project backlog.`;
        document.dispatchEvent(new Event('sdlc-project-work-changed'));
      }
    } catch (error) {
      if (panel.isConnected) status.textContent = error.message;
    } finally {
      destination.disabled = false;
      button.disabled = !destination.value;
    }
  });
  return panel;
}
