const panel = document.querySelector('#project-chat');
const threadForm = document.querySelector('#chat-thread-form');
const messageForm = document.querySelector('#chat-message-form');
const threadPicker = document.querySelector('#chat-thread-picker');
const messages = document.querySelector('#chat-messages');
const notice = document.querySelector('#chat-status');

let context;
let generation = 0;
let busy = false;

function node(tag, value) {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}

async function request(current, path, body) {
  const response = await fetch(`/api/projects/${current.projectId}/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${current.session.token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.any([current.session.abort.signal, AbortSignal.timeout(10_000)]),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'The project conversation request failed.');
  return data;
}

async function mutate(button, operation) {
  const current = context;
  if (!current || busy) return;
  busy = true;
  button.disabled = true;
  try {
    const message = await operation(current);
    if (current !== context) return;
    await load();
    if (current === context) notice.textContent = message;
  } catch (error) {
    if (current === context) notice.textContent = error.message;
  } finally {
    button.disabled = false;
    if (current === context) busy = false;
  }
}

function messageRow(message, assignees, threadId) {
  const row = document.createElement('li');
  row.append(node('strong', 'Owner'), node('p', message.body));
  if (message.assignment) {
    row.append(node('p', `Assigned to ${message.assignment.assignedEmployeeName} · Work item ${message.assignment.workItemId}`));
    return row;
  }
  if (!assignees.length) return row;
  const form = document.createElement('form');
  form.className = 'form-row';
  const title = document.createElement('input');
  title.required = true;
  title.maxLength = 160;
  title.setAttribute('aria-label', `Task title for message ${message.sequence}`);
  title.value = message.body.replace(/\s+/g, ' ').slice(0, 160);
  const assignee = document.createElement('select');
  assignee.required = true;
  assignee.setAttribute('aria-label', `Assignee for message ${message.sequence}`);
  assignee.append(new Option('Choose an assignee', ''),
    ...assignees.map(({ id, name }) => new Option(name, id)));
  const submit = node('button', 'Create and assign task');
  submit.type = 'submit';
  form.append(title, assignee, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void mutate(submit, async (current) => {
      await request(current, `chat/threads/${threadId}/messages/${message.id}/work-item`, {
        kind: 'task', title: title.value, assignedEmployeeId: assignee.value,
      });
      document.dispatchEvent(new Event('sdlc-project-work-changed'));
      return 'Message converted to an assigned task.';
    });
  });
  row.append(form);
  return row;
}

async function load() {
  const current = context;
  if (!current || !panel.open) return;
  const requested = ++generation;
  const [{ threads }, { assignees = [] }] = await Promise.all([
    request(current, 'chat/threads'), request(current, 'work-items'),
  ]);
  if (current !== context || requested !== generation) return;
  const selected = current.threadId && threads.find(({ id }) => id === current.threadId);
  current.threadId = selected?.id ?? threads[0]?.id ?? '';
  threadPicker.replaceChildren(new Option('Choose a conversation', ''),
    ...threads.map(({ id, title }) => new Option(title, id)));
  threadPicker.value = current.threadId;
  messageForm.hidden = !current.threadId;
  messages.replaceChildren();
  if (!current.threadId) return;
  const threadId = current.threadId;
  const data = await request(current, `chat/threads/${threadId}/messages`);
  if (current !== context || requested !== generation) return;
  messages.replaceChildren(...data.messages.map((message) => messageRow(message, assignees, threadId)));
  if (!data.messages.length) messages.append(node('li', 'No messages in this conversation.'));
}

function refresh() {
  const current = context;
  void load().catch(() => {
    if (current === context) notice.textContent = 'Unable to load project conversations.';
  });
}

threadForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const title = threadForm.elements.title.value;
  void mutate(threadForm.querySelector('button'), async (current) => {
    const { thread } = await request(current, 'chat/threads', { title });
    if (current === context) {
      current.threadId = thread.id;
      threadForm.reset();
    }
    return 'Conversation created.';
  });
});
messageForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const body = messageForm.elements.body.value;
  void mutate(messageForm.querySelector('button'), async (current) => {
    await request(current, `chat/threads/${current.threadId}/messages`, { body });
    if (current === context) messageForm.reset();
    return 'Message posted.';
  });
});
threadPicker.addEventListener('change', () => {
  if (!context) return;
  context.threadId = threadPicker.value;
  refresh();
});
panel.addEventListener('toggle', refresh);

export function setChatProject(session, projectId) {
  if (context?.session === session && context?.projectId === projectId) {
    refresh();
    return;
  }
  context = session && projectId ? { session, projectId, threadId: '' } : null;
  panel.hidden = !context;
  generation++;
  busy = false;
  notice.textContent = '';
  messageForm.hidden = true;
  threadForm.reset();
  messageForm.reset();
  threadPicker.replaceChildren();
  messages.replaceChildren();
  refresh();
}
