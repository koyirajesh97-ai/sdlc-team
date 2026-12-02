import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Face, RoleTag, Empty, StatusIcon } from './common.jsx';
import { COLUMNS, stories, sprints, tickets, isDone, nameOf, meetings, activeMeetings, clock, dayClock, ago, t as tsOf, STATUS_LABEL } from '../derive.js';

// ---------- sprint board ----------
export function SprintBoard({ view, people, onSelect, onOpenDoc }) {
  const st = useMemo(() => stories(view.events), [view.events.length, view.mode === 'replay' ? view.now : 0]);
  const sp = useMemo(() => sprints(view.events), [view.events.length, view.mode === 'replay' ? view.now : 0]);
  const [pick, setPick] = useState(null);
  const sprint = (pick != null && sp.all.find((s) => s.number === pick)) || sp.active;
  const ids = sprint && sprint.stories && sprint.stories.length ? sprint.stories : [...st.keys()];
  const cards = ids.map((id) => st.get(id) || { id, title: '', status: 'todo', assignees: [], qa: [] });
  const next = sprint ? sp.all.find((s) => s.number === sprint.number + 1) : null;
  return (
    <div className="board-wrap">
      <header className="tab-head">
        <div>
          <h2>{sprint ? `Sprint ${sprint.number}` : 'Board'}</h2>
          {sprint && sprint.goal && <p className="muted">{sprint.goal}</p>}
        </div>
        {sp.all.length > 1 && (
          <label className="select">Sprint
            <select value={sprint ? sprint.number : ''} onChange={(e) => setPick(+e.target.value)}>
              {sp.all.map((s) => <option key={s.number} value={s.number}>Sprint {s.number}{s.status ? ` (${s.status})` : ''}</option>)}
            </select>
          </label>
        )}
      </header>
      {sprint && <NextSprint sprint={sprint} next={next} cards={cards} />}
      <div className="board">
        {COLUMNS.map(([key, label, re]) => {
          const col = cards.filter((c) => re.test(c.status || 'todo'));
          return (
            <section key={key} className={`col col-${key}`} aria-label={label}>
              <h3>{label} <span className="count">{col.length}</span></h3>
              {col.map((c) => (
                <article key={c.id} className="card">
                  <header><b>{c.id}</b>{c.size && <span className="size">{c.size}</span>}</header>
                  <p>{c.title || 'Untitled story'}</p>
                  <footer>
                    {c.assignees.slice(0, 3).map((a) => (
                      <button key={a} className="assignee" onClick={() => onSelect(a)} title={people[a] ? `${people[a].name}, ${people[a].title}` : a}>
                        <Face person={people[a] || { name: a }} size={20} /><span>{nameOf(people, a).split(' ')[0]}</span>
                      </button>
                    ))}
                    {c.qa.length > 0 && <span className="qa-pill" title="QA tickets">{c.qa.length} QA</span>}
                    <button className="link" onClick={() => onOpenDoc(`docs/sdlc/stories/${c.id}.md`)}>Story</button>
                  </footer>
                </article>
              ))}
            </section>
          );
        })}
      </div>
      {!cards.length && <Empty title="No stories yet">The product owner adds stories when the backlog is ready; they show up here as they move.</Empty>}
    </div>
  );
}

function NextSprint({ sprint, next, cards }) {
  const done = cards.filter((c) => isDone(c.status)).length;
  const pct = cards.length ? Math.round((done / cards.length) * 100) : 0;
  return (
    <div className="sprint-strip">
      <div><span className="muted">Progress</span> <b>{done} of {cards.length} stories done</b> <span className="meter small"><span style={{ width: `${pct}%` }} /></span></div>
      <div>
        <span className="muted">Next sprint</span>{' '}
        {next ? <b>Sprint {next.number}: {next.status === 'ready' ? `ready with ${(next.stories || []).length} stories` : `${next.status || 'being prepared'}, ${(next.stories || []).length} stories so far`}</b>
          : <b>{pct >= 60 ? 'The product team should be preparing it now' : 'Not started yet'}</b>}
      </div>
    </div>
  );
}

// ---------- assignments ----------
export function Assignments({ view, people, onSelect, onOpenDoc }) {
  const tk = useMemo(() => tickets(view.events), [view.events.length, view.mode === 'replay' ? view.now : 0]);
  const team = Object.values(people).filter((p) => p.employment !== 'offboarded' && p.active !== false).sort((a, b) => String(a.name).localeCompare(b.name));
  const all = [...tk.values()];
  const qa = all.filter((k) => k.kind === 'qa');
  return (
    <div className="assign-wrap">
      <header className="tab-head"><div><h2>Who is on what</h2><p className="muted">Every ticket, who has it, and what each person has finished.</p></div></header>
      <table className="assign-table">
        <thead><tr><th scope="col">Teammate</th><th scope="col">Now</th><th scope="col">Assigned</th><th scope="col">Done</th></tr></thead>
        <tbody>
          {team.map((p) => {
            const mine = all.filter((k) => k.owners.includes(p.id));
            const open = mine.filter((k) => !isDone(k.status));
            const done = mine.filter((k) => isDone(k.status));
            return (
              <tr key={p.id}>
                <th scope="row"><button className="who" onClick={() => onSelect(p.id)}><Face person={p} size={24} /><span>{p.name}<RoleTag title={p.title} /></span></button></th>
                <td><span className={`st-inline st-${p.status}`}><StatusIcon status={p.status} size={12} /> {STATUS_LABEL[p.status]}</span><div className="muted small clamp">{p.detail}</div></td>
                <td>{open.length ? open.map((k) => <Ticket key={k.id} k={k} />) : <span className="muted">Nothing assigned</span>}</td>
                <td>{done.length ? <details><summary>{done.length} finished</summary>{done.map((k) => <Ticket key={k.id} k={k} />)}</details> : <span className="muted">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <h2 className="section-title">QA tickets</h2>
      {qa.length ? (
        <table className="qa-table">
          <thead><tr><th scope="col">Ticket</th><th scope="col">Story</th><th scope="col">Scenarios</th><th scope="col">Result</th><th scope="col">Where tested</th><th scope="col">Evidence</th></tr></thead>
          <tbody>
            {qa.map((k) => (
              <tr key={k.id}>
                <th scope="row"><button className="link strong" onClick={() => k.ref && onOpenDoc(k.ref)}>{k.id}</button><div className="muted small">{k.title}</div><div className="small">{k.owners.map((o) => nameOf(people, o)).join(', ')}</div></th>
                <td>{k.story || '—'}</td>
                <td>{k.scenarios ?? '—'}</td>
                <td><span className={`result r-${k.status}`}>{k.status.replace(/_/g, ' ')}</span>{k.passed != null && <div className="small muted">{k.passed} passed{k.failed ? `, ${k.failed} failed` : ''}</div>}</td>
                <td>{k.env || '—'}</td>
                <td>{k.evidence.length ? k.evidence.slice(0, 4).map((ev) => <button key={ev} className="link evidence" onClick={() => onOpenDoc(ev)}>{ev.split('/').pop()}</button>) : <span className="muted">None yet</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <Empty title="No QA tickets yet">After each release-train deploy, QA writes the scenarios (20 to 30 per ticket), tests on the deployed environment and attaches evidence here.</Empty>}
    </div>
  );
}
function Ticket({ k }) {
  return <span className={`ticket tk-${k.kind} s-${k.status}`} title={`${k.title || ''} — ${k.status.replace(/_/g, ' ')}`}><b>{k.id}</b> {k.title ? k.title.slice(0, 42) : ''}</span>;
}

// ---------- standup and meeting transcripts ----------
export function Transcripts({ view, people, onSelect }) {
  const list = useMemo(() => meetings(view.events), [view.events.length, view.mode === 'replay' ? view.now : 0]);
  const live = activeMeetings(list, view.now);
  const [pick, setPick] = useState(null);
  const withLines = list.filter((m) => m.lines.length || !m.end);
  const m = (pick && list.find((x) => x.id === pick)) || live[live.length - 1] || withLines[withLines.length - 1];
  const end = useRef(null);
  const box = useRef(null);
  useEffect(() => {
    const b = box.current; if (!b) return;
    if (b.scrollHeight - b.scrollTop - b.clientHeight < 120) end.current && end.current.scrollIntoView({ block: 'end' });
  }, [m && m.lines.length]);
  return (
    <div className="transcripts">
      <nav className="meeting-list" aria-label="Meetings">
        <h2>Meetings</h2>
        <ol>
          {[...withLines].reverse().slice(0, 40).map((x) => (
            <li key={x.id}>
              <button className={m && x.id === m.id ? 'on' : ''} onClick={() => setPick(x.id)}>
                <b>{cap(x.kind)}</b> {live.includes(x) && <span className="live-tag">Live</span>}
                <span className="muted small">{dayClock(x.start)} · {x.lines.length} line{x.lines.length === 1 ? '' : 's'}</span>
              </button>
            </li>
          ))}
        </ol>
        {!withLines.length && <p className="muted">No meetings yet.</p>}
      </nav>
      <section className="transcript" aria-live="polite" ref={box}>
        {m ? (
          <>
            <header className="tab-head">
              <div><h2>{m.title || cap(m.kind)} {live.includes(m) && <span className="live-tag">Live</span>}</h2>
                <p className="muted">{dayClock(m.start)}{m.end ? ` to ${clock(m.end)}` : ''} · {m.participants.map((id) => nameOf(people, id)).join(', ')}</p></div>
            </header>
            {m.topic && <p className="presenting">{nameOf(people, m.presenter)} is presenting <b>{m.topic}</b></p>}
            <ol className="lines">
              {m.lines.map((l, i) => (
                <li key={i} className={l.speaker === 'user' ? 'from-user' : ''}>
                  <button className="speaker" onClick={() => onSelect(l.speaker)}><Face person={people[l.speaker] || { name: l.speaker }} size={28} /></button>
                  <div><p className="line-head"><b>{nameOf(people, l.speaker)}</b> <RoleTag title={people[l.speaker] && people[l.speaker].title} /> <time className="muted">{clock(l.at)}</time></p><p>{l.text}</p></div>
                </li>
              ))}
            </ol>
            {!m.lines.length && <p className="muted">{live.includes(m) ? 'The meeting has started; lines appear here as people speak.' : 'No transcript was recorded for this meeting.'}</p>}
            <div ref={end} />
          </>
        ) : <Empty title="No standups yet">The daily standup runs with /sdlc-team:standup; its transcript streams here live.</Empty>}
      </section>
    </div>
  );
}
const cap = (s) => String(s || 'meeting').replace(/^./, (c) => c.toUpperCase()).replace(/_/g, ' ');
