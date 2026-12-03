import { setPlanningProject } from './project-planning.js';
import { setChatProject } from './project-chat.js';
import { setActivityProject } from './project-events.js';
import { setWorkProject } from './project-work.js';
const panel = document.querySelector('#organization');
const status = document.querySelector('#organization-status');
const projectForm = document.querySelector('#create-project');
const decisionForm = document.querySelector('#project-decision');
const roleForm = document.querySelector('#role-draft');
const employeeForm = document.querySelector('#employee-hire');
const projectSelect = document.querySelector('#decision-project');
const roleSelect = document.querySelector('#employee-role');
const hireProjectSelect = document.querySelector('#employee-project');
const decisionList = document.querySelector('#decisions');
const roleList = document.querySelector('#roles');
const employeeList = document.querySelector('#employees');

let connection;
let projects = [];
let roles = [];
let employees = [];
let loading = false;
let generation = 0;

async function request(current, endpoint, method = 'GET', body) {
  const response = await fetch(`/api/${endpoint}`, {
    method,
    headers: { authorization: `Bearer ${current.token}`, 'content-type': 'application/json' },
    signal: AbortSignal.any([current.abort.signal, AbortSignal.timeout(10_000)]),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'The organization request failed.');
  return data;
}

function node(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function action(label, handler) {
  const button = node('button', label);
  button.type = 'button';
  button.className = 'secondary';
  button.addEventListener('click', () => submit(button, handler));
  return button;
}

function membershipControls(employee) {
  const row = document.createElement('div');
  row.className = 'form-row';
  const select = document.createElement('select');
  const memberships = new Set(employee.projectIds);
  select.setAttribute('aria-label', `Project membership for ${employee.name}`);
  select.append(new Option('Choose a project', ''), ...projects.map(({ id, name }) =>
    new Option(memberships.has(id) ? `${name} (member)` : name, id)));
  const update = action('Add to project', async (current) => {
    const id = select.value;
    const member = memberships.has(id);
    const projectIds = member ? employee.projectIds.filter((projectId) => projectId !== id) : [...memberships, id];
    await request(current, `employees/${employee.id}`, 'PATCH', { version: employee.version, projectIds });
    return member ? 'Employee removed from project.' : 'Employee added to project.';
  });
  update.disabled = true;
  select.addEventListener('change', () => {
    update.disabled = !select.value;
    update.textContent = memberships.has(select.value) ? 'Remove from project' : 'Add to project';
  });
  row.append(select, update);
  return row;
}

async function renderDecisions(current) {
  const id = projectSelect.value;
  setWorkProject(current, id);
  setPlanningProject(current, id);
  setChatProject(current, id);
  setActivityProject(current, id);
  decisionList.replaceChildren();
  if (!id) return;
  const { decisions } = await request(current, `projects/${id}/decisions`);
  if (connection !== current || projectSelect.value !== id) return;
  decisionList.replaceChildren(...decisions.map(({ title, body }) => {
    const entry = document.createElement('li');
    entry.append(node('strong', title), node('p', body));
    return entry;
  }));
  if (!decisions.length) decisionList.append(node('li', 'No decisions recorded.'));
}

function render() {
  const project = projectSelect.value;
  const role = roleSelect.value;
  const hireProject = hireProjectSelect.value;
  projectSelect.replaceChildren(new Option('Choose a project', ''),
    ...projects.map(({ id, name }) => new Option(name, id)));
  if (projects.some(({ id }) => id === project)) projectSelect.value = project;
  else if (projects.length === 1) projectSelect.value = projects[0].id;
  hireProjectSelect.replaceChildren(new Option('No project', ''),
    ...projects.map(({ id, name }) => new Option(name, id)));
  if (projects.some(({ id }) => id === hireProject)) hireProjectSelect.value = hireProject;
  const published = roles.filter(({ activeVersion }) => activeVersion !== null);
  roleSelect.replaceChildren(new Option('Choose a published role', ''),
    ...published.map(({ id, activeDefinition }) => new Option(activeDefinition.name, id)));
  if (published.some(({ id }) => id === role)) roleSelect.value = role;
  roleList.replaceChildren(...roles.map((role) => {
    const row = document.createElement('li');
    const latest = role.latestVersion;
    const active = role.activeVersion;
    row.append(node('strong', role.latestDefinition.name),
      node('p', `${role.id} · Version ${latest} · ${active ? `Published version ${active}` : 'Unpublished'}`));
    if (!role.latestPublished) {
      row.append(action('Publish latest', async (current) => {
        await request(current, `roles/${role.id}/publish`, 'POST', { revision: role.revision, version: latest });
        return 'Role published.';
      }));
    }
    const edit = node('button', 'Edit draft');
    edit.type = 'button';
    edit.className = 'secondary';
    edit.addEventListener('click', () => {
      roleForm.elements.roleId.value = role.id;
      roleForm.elements.name.value = role.latestDefinition.name;
      roleForm.elements.department.value = role.latestDefinition.department;
      roleForm.elements.responsibilities.value = role.latestDefinition.responsibilities.join('\n');
      roleForm.elements.name.focus();
    });
    row.append(edit);
    if (active && latest > 1) {
      const history = document.createElement('details');
      const versions = document.createElement('div');
      history.append(node('summary', 'Publication history'), versions);
      history.addEventListener('toggle', async () => {
        const current = connection;
        if (!current || !history.open) return;
        try {
          const data = await request(current, `roles/${role.id}/versions`);
          if (connection !== current || !history.isConnected) return;
          const earlier = data.versions.filter(({ action, version }) => action === 'published' && version !== active);
          const buttons = earlier.map(({ version }) => action(`Restore version ${version}`, async (activeConnection) => {
            await request(activeConnection, `roles/${role.id}/rollback`, 'POST', { revision: role.revision, version });
            return `Restored role version ${version}.`;
          }));
          versions.replaceChildren(...(buttons.length ? buttons : [node('p', 'No other published versions.')]));
        } catch {
          if (connection === current) versions.textContent = 'Unable to load publication history.';
        }
      });
      row.append(history);
    }
    return row;
  }));
  if (!roles.length) roleList.append(node('li', 'No roles created.'));
  employeeList.replaceChildren(...employees.map((employee) => {
    const row = document.createElement('li');
    row.append(node('strong', employee.name), node('p', `${employee.department} · ${employee.roleId} · ${employee.status}`));
    const memberProjects = projects.filter(({ id }) => employee.projectIds.includes(id)).map(({ name }) => name);
    if (memberProjects.length) row.append(node('p', `Project memberships: ${memberProjects.join(', ')}`));
    if (employee.status !== 'offboarded') {
      if (projects.length) row.append(membershipControls(employee));
      row.append(action('Offboard', async (current) => {
        await request(current, `employees/${employee.id}/offboard`, 'POST', { version: employee.version });
        return 'Employee offboarded.';
      }));
    }
    return row;
  }));
  if (!employees.length) employeeList.append(node('li', 'No employees hired.'));
}

async function refresh(current) {
  const requested = ++generation;
  const [projectData, roleData, employeeData] = await Promise.all([
    request(current, 'projects'), request(current, 'roles'), request(current, 'employees'),
  ]);
  if (connection !== current || requested !== generation) return;
  projects = projectData.projects;
  roles = roleData.roles;
  employees = employeeData.employees;
  render();
  await renderDecisions(current);
}

async function submit(button, handler) {
  const current = connection;
  if (!current || loading) return;
  loading = true;
  button.disabled = true;
  try {
    const message = await handler(current);
    if (connection !== current) return;
    await refresh(current);
    if (connection === current) status.textContent = message;
  } catch (error) {
    if (connection === current) status.textContent = error.message;
  } finally {
    button.disabled = false;
    if (connection === current) {
      loading = false;
      if (!button.isConnected) panel.querySelector('summary')?.focus();
    }
  }
}

function bind(form, handler) {
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit(form.querySelector('button'), (current) => handler(current, new FormData(form)));
  });
}

bind(projectForm, async (current, fields) => {
  const { project } = await request(current, 'projects', 'POST', Object.fromEntries(fields));
  if (connection === current) {
    projectForm.reset();
    projectSelect.append(new Option(project.name, project.id, true, true));
  }
  return 'Project created.';
});

bind(decisionForm, async (current, fields) => {
  const project = projects.find(({ id }) => id === fields.get('projectId'));
  if (!project) throw new Error('Choose a project.');
  await request(current, `projects/${project.id}/decisions`, 'POST', {
    revision: project.revision, title: fields.get('title'), body: fields.get('body'),
  });
  if (connection === current) {
    decisionForm.elements.title.value = '';
    decisionForm.elements.body.value = '';
  }
  return 'Decision recorded.';
});

bind(roleForm, async (current, fields) => {
  const id = fields.get('roleId').trim();
  const role = roles.find((item) => item.id === id);
  const definition = { ...role?.latestDefinition, name: fields.get('name'), department: fields.get('department'),
    responsibilities: fields.get('responsibilities').split('\n').map((line) => line.trim()).filter(Boolean) };
  await request(current, `roles/${encodeURIComponent(id)}/draft`, 'POST', { revision: role?.revision ?? 0, definition });
  if (connection === current) roleForm.reset();
  return 'Role draft saved.';
});

bind(employeeForm, async (current, fields) => {
  const role = roles.find(({ id }) => id === fields.get('roleId'));
  if (!role?.activeVersion) throw new Error('Choose a published role.');
  const projectId = fields.get('projectId');
  await request(current, 'employees', 'POST', {
    name: fields.get('name'),
    roleId: role.id,
    roleVersion: role.activeVersion,
    department: role.activeDefinition.department,
    projectIds: projectId ? [projectId] : [],
  });
  if (connection === current) employeeForm.reset();
  return 'Employee hired.';
});

projectSelect.addEventListener('change', () => {
  const current = connection;
  if (current) renderDecisions(current).catch(() => {
    if (connection === current) status.textContent = 'Unable to load project decisions.';
  });
});

function load() {
  const current = connection;
  if (current && panel.open) void refresh(current).catch(() => {
    if (connection === current) status.textContent = 'Unable to load the organization.';
  });
}

panel.addEventListener('toggle', load);

export function connectOrganization(current) {
  connection = current;
  load();
}

export function disconnectOrganization() {
  connection = undefined;
  setWorkProject(undefined, '');
  setPlanningProject(undefined, '');
  setChatProject(undefined, '');
  setActivityProject(undefined, '');
  loading = false;
  projects = [];
  roles = [];
  employees = [];
  status.textContent = '';
  for (const form of [projectForm, decisionForm, roleForm, employeeForm]) form.reset();
  decisionList.replaceChildren();
  render();
}
