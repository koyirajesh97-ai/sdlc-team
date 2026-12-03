function node(tag, text) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  return item;
}

function outcomeInput(label) {
  const picker = document.createElement('select');
  picker.required = true;
  picker.setAttribute('aria-label', label);
  picker.append(new Option('Choose outcome', ''), new Option('Passed', 'passed'), new Option('Failed', 'failed'));
  return picker;
}

export function acceptanceEvidence(item, handoff, request) {
  const panel = document.createElement('details');
  const notice = node('p');
  notice.setAttribute('role', 'status');
  const body = document.createElement('div');
  panel.append(node('summary', 'Manual QA and UAT evidence'), notice, body);
  let busy = false;

  function stageForm(stage, target) {
    const form = document.createElement('form');
    const notes = document.createElement('textarea');
    notes.rows = 2;
    notes.maxLength = 4000;
    notes.setAttribute('aria-label', `${stage.toUpperCase()} manual notes`);
    notes.required = stage === 'uat';
    const result = stage === 'uat' ? outcomeInput('UAT outcome') : null;
    const criteria = stage === 'qa' ? item.acceptanceCriteria.map((criterion, index) => {
      const label = node('label', criterion + ' ');
      const input = outcomeInput(`Outcome for criterion ${index + 1}`);
      label.append(input);
      form.append(label);
      return input;
    }) : null;
    if (result) form.append(result);
    const noteLabel = node('label', 'Manual review notes');
    noteLabel.append(notes);
    const submit = node('button', `Record manual ${stage.toUpperCase()}`);
    submit.type = 'submit';
    form.append(noteLabel, submit);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      submit.disabled = true;
      const payload = { expectedRevision: item.revision, commitSha: handoff.commitSha, notes: notes.value };
      if (criteria) payload.criteriaResults = criteria.map((input, criterionIndex) => ({ criterionIndex, outcome: input.value }));
      if (result) payload.outcome = result.value;
      try {
        await request(`/acceptance/${stage}`, 'POST', payload);
        await load();
        if (panel.isConnected) notice.textContent = `Manual ${stage.toUpperCase()} recorded.`;
      } catch (error) {
        if (panel.isConnected) notice.textContent = error.message;
      } finally {
        submit.disabled = false;
        busy = false;
      }
    });
    target.append(form);
  }

  function stageView(stage, record, eligible) {
    const section = document.createElement('section');
    const title = stage.toUpperCase();
    section.append(node('h4', title));
    if (record) {
      section.append(node('p', `Manual ${title}: ${record.outcome} · ${record.status}`));
      if (record.notes) section.append(node('p', record.notes));
    }
    if (record?.status === 'current') return section;
    if (eligible) stageForm(stage, section);
    else section.append(node('p', stage === 'qa' ? 'QA requires a current verified handoff and acceptance criteria.'
      : 'UAT requires a passing manual QA record for this revision.'));
    return section;
  }

  async function load() {
    try {
      const [{ record: qa }, { record: uat }] = await Promise.all([
        request('/acceptance/qa', 'GET'), request('/acceptance/uat', 'GET'),
      ]);
      if (!panel.isConnected) return;
      const current = handoff.status === 'ready';
      body.replaceChildren(stageView('qa', qa, current && item.acceptanceCriteria.length > 0),
        stageView('uat', uat, current && qa?.status === 'current' && qa.outcome === 'passed'));
    } catch (error) {
      if (panel.isConnected) notice.textContent = error.message;
    }
  }

  panel.addEventListener('toggle', () => { if (panel.open) void load(); });
  return panel;
}
