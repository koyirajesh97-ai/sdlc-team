import React, { useMemo, useState } from 'react';
import { Face, RoleTag, Empty, StatusIcon } from './common.jsx';
import { openTicket } from './Ticket.jsx';
import { COLUMNS, stories, sprints, tickets, isDone, nameOf, statusText, STATUS_LABEL } from '../derive.js';

const PRIORITY = { P0: 0, P1: 1, P2: 2, P3: 3 };

// ---------- sprint board with a sprint switcher and the backlog ----------
export function SprintView({ view, people }) {
  const key = `${view.events.length}-${view.stories.length}-${view.mode === 'replay' ? view.now : 0}`;
  const st = useMemo(() => stories(view.events, view.stories), [key]);
  const sp = useMemo(() => sprints(view.events), [key]);
  const [pick, setPick] = useState(null); // sprint number, or 'backlog'
  const current = pick === 'backlog' ? null : (pick != null && sp.all.find((s) => s.number === pick)) || sp.active;
  const inSprint = (sprint) => (sprint.stories && sprint.stories.length ? sprint.stories : [...st.values()].filter((x) => String(x.sprint) === String(sprint.number)).map((x) => x.id));
  const planned = new Set(sp.all.flatMap((s) => inSprint(s)));
  const backlog = [...st.values()].filter((x) => !planned.has(x.id) && !isDone(x.status)).sort((a, b) => (PRIORITY[a.priority] ?? 9) - (PRIORITY[b.priority] ?? 9) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  const showBacklog = pick === 'backlog' || !current;
  const ids = current ? inSprint(current) : [];
  const cards = ids.map((id) => st.get(id) || { id, title: '', status: 'todo', assignees: [], qa: [] });
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{showBacklog ? 'Backlog' : `Sprint ${current.number}`}</h1>
          <p className="muted">{showBacklog ? `${backlog.length} stories not in a sprint yet, highest priority first.` : current.goal || 'No sprint goal recorded.'}</p>
        </div>
        <div className="switcher" role="tablist" aria-label="Choose a sprint">
          {sp.all.map((s) => (
            <button key={s.number} role="tab" aria-selected={!showBacklog && current && current.number === s.number} className={!showBacklog && current && current.number === s.number ? 'on' : ''} onClick={() => setPick(s.number)}>
              Sprint {s.number}<span className="muted small"> {s === sp.active ? 'now' : s.status === 'ready' ? 'ready' : /closed|done/.test(s.status) ? 'done' : s.status}</span>
            </button>
          ))}
          <button role="tab" aria-selected={showBacklog} className={showBacklog ? 'on' : ''} onClick={() => setPick('backlog')}>Backlog <span className="muted small">{backlog.length}</span></button>
        </div>
      </header>
      {!showBacklog && <SprintStrip sprint={current} next={sp.all.find((s) => s.number === current.number + 1)} cards={cards} />}
      {!showBacklog && (
        <div className="board">
          {COLUMNS.map(([k, label, re]) => {
            const col = cards.filter((c) => re.test(c.status || 'todo'));
            return (
              <section key={k} className={`col col-${k}`} aria-label={label}>
                <h2>{label}<span className="count">{col.length}</span></h2>
                {col.map((c) => <StoryCard key={c.id} c={c} people={people} />)}
                {!col.length && <p className="col-empty">—</p>}
              </section>
            );
          })}
        </div>
      )}
      {showBacklog && (
        backlog.length ? (
          <table className="table">
            <thead><tr><th scope="col">Story</th><th scope="col">Priority</th><th scope="col">Size</th><th scope="col">Epic</th><th scope="col">Status</th></tr></thead>
            <tbody>{backlog.map((x) => (
              <tr key={x.id} className="clickable" onClick={() => openTicket(x.id)}>
                <th scope="row"><button className="link strong" onClick={(e) => { e.stopPropagation(); openTicket(x.id); }}>{x.id}</button> {x.title || 'Untitled story'}</th>
                <td>{x.priority || '—'}</td><td>{x.size || '—'}</td><td>{x.epic || '—'}</td><td>{statusText(x.status)}</td>
              </tr>))}
            </tbody>
          </table>
        ) : <Empty title="The backlog is empty">The product owner adds stories here; planning moves them into a sprint.</Empty>
      )}
      {!showBacklog && !cards.length && <Empty title="No stories in this sprint">Planning hasn't put any stories here yet.</Empty>}
    </div>
  );
}

function StoryCard({ c, people }) {
  return (
    <button className="card" onClick={() => openTicket(c.id)} aria-label={`${c.id} ${c.title}`}>
      <span className="card-top"><b>{c.id}</b>{c.size && <span className="size">{c.size}</span>}</span>
      <span className="card-title">{c.title || 'Untitled story'}</span>
      <span className="card-foot">
        {c.assignees.slice(0, 3).map((a) => <span key={a} className="assignee" title={people[a] ? `${people[a].name}, ${people[a].title}` : a}><Face person={people[a] || { name: nameOf(people, a) }} size={20} />{nameOf(people, a).split(' ')[0]}</span>)}
        {c.qa.length > 0 && <span className="qa-pill">{c.qa.length} QA</span>}
      </span>
    </button>
  );
}

function SprintStrip({ sprint, next, cards }) {
  const done = cards.filter((c) => isDone(c.status)).length;
  const pct = cards.length ? Math.round((done / cards.length) * 100) : 0;
  return (
    <div className="strip">
      <div><span className="muted">Progress</span> <b>{done} of {cards.length} done</b> <span className="meter small"><span style={{ width: `${pct}%` }} /></span></div>
      <div><span className="muted">Next sprint</span> <b>{next ? (next.status === 'ready' ? `Sprint ${next.number} is ready (${(next.stories || []).length} stories)` : `Sprint ${next.number}: ${next.status || 'being prepared'}`) : pct >= 60 ? 'The product team is preparing it' : 'Not started yet'}</b></div>
    </div>
  );
}

// ---------- who has what ----------
export function Assignments({ view, people, onSelect }) {
  const key = `${view.events.length}-${view.stories.length}-${view.mode === 'replay' ? view.now : 0}`;
  const tk = useMemo(() => tickets(view.events), [key]);
  const st = useMemo(() => stories(view.events, view.stories), [key]);
  // stories assigned only through the story document's front matter count too
  const all = [...tk.values()];
  for (const s of st.values()) if (!tk.has(s.id) && s.assignees.length) all.push({ id: s.id, kind: 'story', title: s.title, status: s.status, owners: s.assignees, evidence: [] });
  for (const k of all) if (k.kind === 'story' && st.get(k.id)) { const s = st.get(k.id); k.status = s.status || k.status; k.title = k.title || s.title; }
  const team = Object.values(people).filter((p) => p.employment !== 'offboarded' && p.active !== false).sort((a, b) => String(a.name).localeCompare(b.name));
  const qa = all.filter((k) => k.kind === 'qa');
  return (
    <div className="page">
      <header className="page-head"><div><h1>Assignments</h1><p className="muted">What each person is working on, what is waiting for them, and what they finished. Click a ticket to open it.</p></div></header>
      <div className="people-grid">
        {team.map((p) => {
          const mine = all.filter((k) => k.owners.includes(p.id));
          const doing = mine.filter((k) => /in_progress|review|testing|qa|uat|blocked/.test(k.status));
          const todo = mine.filter((k) => !isDone(k.status) && !doing.includes(k));
          const done = mine.filter((k) => isDone(k.status));
          return (
            <article key={p.id} className="person-card">
              <header>
                <button className="who" onClick={() => onSelect(p.id)}><Face person={p} size={30} /><span>{p.name}<RoleTag title={p.title} /></span></button>
                <span className={`st-inline st-${p.status}`}><StatusIcon status={p.status} size={12} /> {STATUS_LABEL[p.status]}</span>
              </header>
              {doing.length > 0 && <TicketGroup label="Working on" items={doing} />}
              {todo.length > 0 && <TicketGroup label="Assigned, not started" items={todo} />}
              {done.length > 0 && <TicketGroup label={`Done (${done.length})`} items={done} collapsed={done.length > 3} />}
              {!mine.length && <p className="muted small">No tickets assigned.{p.detail && p.status === 'working' ? ` Now: ${p.detail}` : ''}</p>}
            </article>
          );
        })}
      </div>
      <h2 className="section-title">QA tickets</h2>
      {qa.length ? (
        <table className="table">
          <thead><tr><th scope="col">Ticket</th><th scope="col">Story</th><th scope="col">Scenarios</th><th scope="col">Result</th><th scope="col">Environment</th><th scope="col">Tester</th></tr></thead>
          <tbody>{qa.map((k) => (
            <tr key={k.id} className="clickable" onClick={() => openTicket(k.id)}>
              <th scope="row"><button className="link strong" onClick={(e) => { e.stopPropagation(); openTicket(k.id); }}>{k.id}</button> <span className="muted small">{k.title}</span></th>
              <td>{k.story ? <button className="link" onClick={(e) => { e.stopPropagation(); openTicket(k.story); }}>{k.story}</button> : '—'}</td>
              <td>{k.scenarios ?? '—'}</td>
              <td><span className={`result r-${k.status}`}>{statusText(k.status)}</span>{k.passed != null && <span className="muted small"> {k.passed} passed{k.failed ? `, ${k.failed} failed` : ''}</span>}</td>
              <td>{k.env || '—'}</td>
              <td>{k.owners.map((o) => nameOf(people, o)).join(', ') || '—'}</td>
            </tr>))}
          </tbody>
        </table>
      ) : <Empty title="No QA tickets yet">After each release-train deploy, QA writes 20–30 scenarios per ticket, tests on the deployed environment and attaches evidence.</Empty>}
    </div>
  );
}

function TicketGroup({ label, items, empty, collapsed }) {
  const body = items.length ? (
    <ul className="ticket-list">
      {items.map((k) => (
        <li key={k.id}>
          <button className={`ticket-chip tk-${k.kind}`} onClick={() => openTicket(k.id)}>
            <b>{k.id}</b><span>{k.title || ''}</span><em>{statusText(k.status)}</em>
          </button>
        </li>
      ))}
    </ul>
  ) : <p className="muted small">{empty}</p>;
  return collapsed ? <details className="tgroup"><summary>{label}</summary>{body}</details> : <div className="tgroup"><h3>{label}</h3>{body}</div>;
}
