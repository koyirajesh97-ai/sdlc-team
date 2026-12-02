import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Face, RoleTag, Empty } from './common.jsx';
import { meetings, nameOf, kindText, clock, dayClock } from '../derive.js';

const ENDED = { ended: 'Ended', 'no activity': 'Ended — no activity for 30 minutes', 'session ended': 'Ended — the Claude Code session closed', 'everyone left': 'Ended — everyone moved to another meeting' };
const dateKey = (ms) => new Date(ms).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

// Daily standups only.
export function Standups({ view, people, onSelect, onOpenDoc }) {
  const all = useMemo(() => meetings(view.events, view.now).filter((m) => m.kind === 'standup'), [view.events.length, view.mode === 'replay' ? view.now : Math.floor(view.now / 60000)]);
  return <MeetingBrowser list={all} view={view} people={people} onSelect={onSelect} onOpenDoc={onOpenDoc} heading="Standups" groupByDay
    empty={<Empty title="No standup yet today">The team holds one every working morning (/sdlc-team:standup). Its transcript streams here as people speak.</Empty>} />;
}

// Everything else: planning, refinement, reviews, demos, retros, kickoffs, huddles, the CEO's and HR's meetings.
export function Meetings({ view, people, onSelect, onOpenDoc, focus }) {
  const all = useMemo(() => meetings(view.events, view.now).filter((m) => m.kind !== 'standup'), [view.events.length, view.mode === 'replay' ? view.now : Math.floor(view.now / 60000)]);
  const kinds = [...new Set(all.map((m) => m.kind))];
  const [kind, setKind] = useState('all');
  const list = all.filter((m) => kind === 'all' || (kind === 'live' ? !m.end : m.kind === kind));
  return (
    <MeetingBrowser list={list} view={view} people={people} onSelect={onSelect} onOpenDoc={onOpenDoc} heading="Meetings" focus={focus}
      filters={(
        <div className="chips" role="group" aria-label="Show meetings">
          {['all', 'live', ...kinds].map((k) => <button key={k} className={`chip${kind === k ? ' on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{k === 'all' ? 'All' : k === 'live' ? 'Happening now' : kindText(k)}</button>)}
        </div>
      )}
      empty={<Empty title="No meetings yet">Planning, refinement, reviews, demos and retros appear here with their live transcripts.</Empty>} />
  );
}

function MeetingBrowser({ list, view, people, onSelect, onOpenDoc, heading, filters, empty, groupByDay, focus }) {
  const [pick, setPick] = useState(focus || null);
  useEffect(() => { if (focus) setPick(focus); }, [focus]);
  const sorted = [...list].sort((a, b) => b.start - a.start);
  const m = (pick && list.find((x) => x.id === pick)) || sorted.find((x) => !x.end) || sorted[0];
  const groups = [];
  for (const x of sorted) { const k = groupByDay ? dateKey(x.start) : null; const g = groups.find((y) => y.k === k); if (g) g.items.push(x); else groups.push({ k, items: [x] }); }
  return (
    <div className="split">
      <nav className="split-list" aria-label={heading}>
        <header className="list-head"><h2>{heading}</h2>{filters}</header>
        {groups.map((g) => (
          <div key={g.k || 'all'}>
            {g.k && <h3 className="day">{g.k}</h3>}
            <ol>
              {g.items.map((x) => (
                <li key={x.id}>
                  <button className={m && x.id === m.id ? 'on' : ''} onClick={() => setPick(x.id)}>
                    <span className="row1"><b>{groupByDay ? `Standup at ${clock(x.start)}` : x.title}</b>{!x.end && <span className="live-tag">Live</span>}</span>
                    <span className="muted small">{groupByDay ? '' : `${kindText(x.kind)} · ${dayClock(x.start)} · `}{x.participants.length} people · {x.lines.length} line{x.lines.length === 1 ? '' : 's'}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        ))}
        {!list.length && <p className="muted pad">Nothing here yet.</p>}
      </nav>
      {m ? <Transcript m={m} view={view} people={people} onSelect={onSelect} onOpenDoc={onOpenDoc} /> : <div className="split-main">{empty}</div>}
    </div>
  );
}

function Transcript({ m, view, people, onSelect, onOpenDoc }) {
  const box = useRef(null);
  const live = !m.end;
  useEffect(() => {
    const b = box.current; if (!b) return;
    if (live && b.scrollHeight - b.scrollTop - b.clientHeight < 160) b.scrollTop = b.scrollHeight;
  }, [m.id, m.lines.length]);
  return (
    <section className="split-main transcript" ref={box} aria-live={live ? 'polite' : 'off'}>
      <header className="meeting-head">
        <div>
          <p className="eyebrow-kind">{kindText(m.kind)}</p>
          <h2>{m.title} {live && <span className="live-tag">Live</span>}</h2>
          <p className="muted">{dayClock(m.start)}{m.end ? ` – ${clock(m.end)}` : ' · in progress'}{m.end ? ` · ${ENDED[m.endReason] || 'Ended'}` : ''}</p>
        </div>
        {m.notes && <button className="btn" onClick={() => onOpenDoc(m.notes)}>Meeting notes</button>}
      </header>
      <div className="attendees">
        {m.participants.map((id) => (
          <button key={id} className="attendee" onClick={() => onSelect(id)} title={people[id] ? `${people[id].name}, ${people[id].title}` : id}>
            <Face person={people[id] || { name: nameOf(people, id) }} size={26} /><span>{nameOf(people, id)}</span>
          </button>
        ))}
      </div>
      {m.topic && <p className="presenting"><b>{nameOf(people, m.presenter)}</b> is presenting “{m.topic}”</p>}
      <ol className="lines">
        {m.lines.map((l, i) => (
          <li key={i}>
            <button className="speaker" onClick={() => onSelect(l.speaker)} aria-label={nameOf(people, l.speaker)}><Face person={people[l.speaker] || { name: nameOf(people, l.speaker) }} size={30} /></button>
            <div>
              <p className="line-head"><b>{nameOf(people, l.speaker)}</b> <RoleTag title={people[l.speaker] && people[l.speaker].title} /> <time className="muted">{clock(l.at)}</time></p>
              <p>{l.text}</p>
            </div>
          </li>
        ))}
      </ol>
      {!m.lines.length && <p className="muted pad">{live ? 'Waiting for the first person to speak. Each teammate’s words appear here the moment they finish speaking.' : 'Nothing was recorded in this meeting.'}</p>}
      {live && m.lines.length > 0 && <p className="typing muted small">Live — new lines appear as people speak.</p>}
    </section>
  );
}
