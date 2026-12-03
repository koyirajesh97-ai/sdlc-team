import { acceptanceEvidence } from './acceptance-evidence.js';
function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

export function developerHandoff(item, request) {
  const panel = document.createElement('details');
  const status = node('p');
  status.setAttribute('role', 'status');
  const body = document.createElement('div');
  panel.append(node('summary', 'Developer CI handoff'), status, body);
  let pending = false;

  function show({ handoff, verificationEnabled }) {
    body.replaceChildren();
    if (handoff) {
      const label = handoff.status === 'ready' ? 'Verified and ready for QA' : 'Stale verification';
      body.append(node('strong', label));
      body.append(node('p', `Commit ${handoff.commitSha} · GitHub run ${handoff.runId}`));
      const jobs = document.createElement('ul');
      for (const job of handoff.evidence.jobs) {
        const entry = document.createElement('li');
        const url = URL.parse(job.url);
        if (url?.origin === 'https://github.com') {
          const link = node('a', job.name);
          link.href = url.href;
          link.rel = 'noreferrer';
          entry.append(link);
        } else entry.textContent = job.name;
        jobs.append(entry);
      }
      body.append(jobs, acceptanceEvidence(item, handoff, request));
    }
    if (!verificationEnabled) {
      body.append(node('p', 'Configure a trusted GitHub policy for this project to verify CI evidence.'));
      return;
    }
    if (handoff?.status === 'ready') return;
    const form = document.createElement('form');
    const sha = document.createElement('input');
    sha.setAttribute('aria-label', `Commit SHA for ${item.title}`);
    sha.placeholder = 'Full commit SHA';
    sha.pattern = '[a-f0-9]{40}';
    sha.required = true;
    const run = document.createElement('input');
    run.setAttribute('aria-label', `GitHub run ID for ${item.title}`);
    run.placeholder = 'GitHub run ID';
    run.inputMode = 'numeric';
    run.pattern = '[1-9][0-9]*';
    run.required = true;
    const submit = node('button', 'Verify CI handoff');
    submit.type = 'submit';
    form.className = 'form-row';
    form.append(sha, run, submit);
    body.append(form);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (pending) return;
      pending = true;
      submit.disabled = true;
      status.textContent = 'Checking the configured workflow…';
      try {
        const data = await request('/handoff', 'POST', { expectedRevision: item.revision, commitSha: sha.value, runId: Number(run.value) });
        if (panel.isConnected) {
          status.textContent = 'Developer handoff verified.';
          show(data);
        }
      } catch (error) {
        if (panel.isConnected) status.textContent = error.message;
      } finally {
        pending = false;
        submit.disabled = false;
      }
    });
  }

  panel.addEventListener('toggle', async () => {
    if (!panel.open || pending) return;
    pending = true;
    status.textContent = 'Loading CI handoff…';
    try {
      const data = await request('/handoff', 'GET');
      if (panel.isConnected) {
        status.textContent = '';
        show(data);
      }
    } catch (error) {
      if (panel.isConnected) status.textContent = error.message;
    } finally {
      pending = false;
    }
  });
  return panel;
}
