import React, { useMemo, useState } from 'react';
import { StatusIcon, StatusChip, Face, RoleTag, Empty, KindIcon } from './common.jsx';
import { openTicket } from './Ticket.jsx';
import { STATUS_ORDER, STATUS_LABEL, ago, clock, nameOf, historyFor, describe, analytics, tickets, stories, isDone, toolRows, hours, tok, usd, statusText, t as tsOf } from '../derive.js';

const SOURCE_NOTE = { schedule: 'from the schedule', usage: 'usage limit', team: 'whole team' };
export const DEPARTMENTS = [
  ['Leadership', ['exec', 'hr', 'lead']],
  ['Product', ['product']],
  ['Engineering', ['eng', 'data', 'spec']],
  ['Quality', ['quality']],
  ['Release', ['release']]
];
const deptOf = (p) => (DEPARTMENTS.find(([, sq]) => sq.includes(p.squad)) || ['Engineering'])[0];

// ---------- the team, by department ----------
export function TeamList({ people, now, stale, staleSince, selected, onSelect, mode }) {
  const list = Object.values(people).filter((p) => p.employment !== 'offboarded' && p.active !== false);
  const waiting = list.filter((p) => p.status === 'waiting');
  const counts = {};
  for (const p of list) counts[p.status || 'none'] = (counts[p.status || 'none'] || 0) + 1;
  return (
    <div className="team">
      <p className="team-summary">{['working', 'waiting', 'blocked', 'on_break', 'idle', 'off_duty', 'none'].filter((s) => counts[s]).map((s) => (
        <span key={s} className={`sum st-${s}`}><StatusIcon status={s} size={11} />{counts[s]} {STATUS_LABEL[s].toLowerCase()}</span>))}</p>
      {stale && mode === 'live' && <p className="note warn" role="status">Live updates paused{staleSince ? ` since ${clock(staleSince)}` : ''}. Showing the last known statuses until the office reconnects.</p>}
      {mode === 'replay' && <p className="note info">The team as it was at {clock(now)}.</p>}
      {waiting.length > 0 && <p className="note need">{waiting.map((p) => p.name).join(', ')} {waiting.length === 1 ? 'is' : 'are'} waiting on you.</p>}
      {DEPARTMENTS.map(([dept]) => {
        const rows = list.filter((p) => deptOf(p) === dept).sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) || String(a.name).localeCompare(b.name));
        if (!rows.length) return null;
        return (
          <section key={dept} className="dept">
            <h3>{dept}</h3>
            <ul>{rows.map((p) => <TeamRow key={p.id} p={p} now={now} stale={stale && mode === 'live'} selected={selected === p.id} onSelect={onSelect} />)}</ul>
          </section>
        );
      })}
      {!list.length && <Empty title="Nobody has joined yet">Start with /sdlc-team:idea or /sdlc-team:onboard; people appear here as they are hired.</Empty>}
    </div>
  );
}

function TeamRow({ p, now, stale, selected, onSelect }) {
  const st = p.status || 'none';
  const task = (p.tasks && p.tasks.length ? p.tasks.map((x) => x.title || x.id).join(' · ') : '') || p.detail || '';
  const when = st === 'none'
    ? (p.lastKnown ? `last seen ${STATUS_LABEL[p.lastKnown.status] ? STATUS_LABEL[p.lastKnown.status].toLowerCase() : p.lastKnown.status} ${ago(p.lastKnown.at, now)}` : 'no signal yet')
    : (p.confirmedAt ? ago(p.confirmedAt, now) : '');
  return (
    <li>
      <button type="button" className={`trow st-${st}${selected ? ' is-selected' : ''}${stale ? ' is-stale' : ''}`} onClick={() => onSelect(selected ? null : p.id)} aria-pressed={selected}>
        <Face person={p} size={30} />
        <span className="trow-main">
          <span className="trow-name">{p.name}<RoleTag title={p.title} /></span>
          <span className="trow-line"><StatusIcon status={st} size={11} /><b>{STATUS_LABEL[st]}</b>{p.source && SOURCE_NOTE[p.source] && <i> · {SOURCE_NOTE[p.source]}</i>}{stale && <em className="stale-tag">stale</em>}<span className="when">{when}</span></span>
          {task && st !== 'off_duty' && st !== 'none' && <span className="trow-task">{task}</span>}
        </span>
      </button>
    </li>
  );
}

// ---------- live searches and tools ----------
const FILTERS = [['all', 'All'], ['search', 'Searches'], ['fetch', 'Web'], ['shell', 'Commands'], ['file', 'Files'], ['delegate', 'Hand-offs']];
export function LiveLog({ view, people, filterPerson, onClearPerson, compact }) {
  const [kind, setKind] = useState('all');
  const rows = useMemo(() => toolRows(view.tools, view.events, people), [view.tools.length, view.events.length, view.mode === 'replay' ? view.now : 0]);
  const shown = rows.filter((r) => (kind === 'all' || r.kind === kind || (kind === 'file' && r.kind === 'search-code')) && (!filterPerson || r.who === filterPerson)).slice(0, 250);
  return (
    <div className={`log${compact ? ' is-compact' : ''}`}>
      {!compact && (
        <div className="chips" role="group" aria-label="Show">
          {FILTERS.map(([k, label]) => <button key={k} className={`chip${kind === k ? ' on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>)}
        </div>
      )}
      {filterPerson && !compact && <p className="note info">Only {nameOf(people, filterPerson)} · <button className="link" onClick={onClearPerson}>everyone</button></p>}
      <ol className="log-list">
        {shown.map((r) => (
          <li key={r.key} className={`log-row k-${r.kind}${r.end ? '' : ' is-running'}`}>
            <KindIcon kind={r.kind} />
            <div className="log-main">
              <div className="log-who">{nameOf(people, r.who)}<span className="muted"> · {r.end ? (r.duration != null ? fmtDur(r.duration) : 'done') : <span className="running">running</span>}</span></div>
              <div className="log-target" title={r.target}>{r.target || r.tool}</div>
            </div>
            <time className="log-time">{clock(r.start || r.end)}</time>
          </li>
        ))}
      </ol>
      {!shown.length && <Empty title="Nothing yet">Searches, web pages, commands and file edits show up here the moment someone starts them.</Empty>}
    </div>
  );
}
const fmtDur = (ms) => (ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s` : `${Math.round(ms / 60000)} min`);

// ---------- one person ----------
export function Person({ id, view, people, onClose, onOpenDoc }) {
  const p = people[id];
  const now = view.now;
  const key = `${view.events.length}-${view.stories.length}-${view.mode === 'replay' ? view.now : 0}`;
  const hist = useMemo(() => historyFor(view.events, id, 50), [id, key]);
  const stats = useMemo(() => analytics(view.events).list.find((r) => r.id === id), [id, view.events.length]);
  const mine = useMemo(() => {
    const st = stories(view.events, view.stories);
    const list = [...tickets(view.events).values()].filter((k) => k.owners.includes(id));
    for (const s of st.values()) if (s.assignees.includes(id) && !list.find((k) => k.id === s.id)) list.push({ id: s.id, kind: 'story', title: s.title, status: s.status, owners: s.assignees });
    for (const k of list) if (st.get(k.id)) k.status = st.get(k.id).status || k.status;
    return list;
  }, [id, key]);
  const [tab, setTab] = useState('now');
  if (!p) return null;
  const st = p.status || 'none';
  const open = mine.filter((k) => !isDone(k.status));
  const done = mine.filter((k) => isDone(k.status));
  const leave = view.schedule && view.schedule.people && view.schedule.people[id] && view.schedule.people[id].leave;
  const chip = (k) => <li key={k.id}><button className={`ticket-chip tk-${k.kind}`} onClick={() => openTicket(k.id)}><b>{k.id}</b><span>{k.title}</span><em>{statusText(k.status)}</em></button></li>;
  return (
    <div className="person">
      <header className="person-head">
        <Face person={p} size={44} />
        <div>
          <h2>{p.name}</h2>
          <p className="muted">{p.title}{p.level && !String(p.title || '').includes(p.level) ? `, level ${p.level}` : ''}</p>
          {p.stack && <p className="muted small">{p.stack}</p>}
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Back to the team">✕</button>
      </header>
      <div className="person-now">
        <StatusChip status={st} stale={view.stale} />
        <span className="muted small">{st === 'none' ? (p.lastKnown ? `Last known ${STATUS_LABEL[p.lastKnown.status] || p.lastKnown.status} at ${clock(p.lastKnown.at)}` : 'No signal yet') : `${p.confirmedAt ? `confirmed ${ago(p.confirmedAt, now)}` : ''}${p.until ? `, until ${clock(p.until)}` : ''}`}</span>
        {(st === 'none' ? p.lastKnown && p.lastKnown.detail : p.detail) && <p>{st === 'none' ? p.lastKnown.detail : p.detail}</p>}
        {p.activity && <p className="activity-line"><KindIcon kind={p.activity.kind} /><code>{p.activity.target || p.activity.tool}</code><span className="muted small">{p.activity.running ? 'now' : ago(p.activity.at, now)}</span></p>}
      </div>
      <div className="seg" role="tablist">
        {[['now', 'Tickets'], ['done', 'History'], ['log', 'Tools'], ['numbers', 'Numbers']].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div className="person-body">
        {tab === 'now' && (
          <>
            {open.length ? <ul className="ticket-list">{open.map(chip)}</ul> : <p className="muted">No open tickets.</p>}
            {done.length > 0 && <details><summary>{done.length} finished</summary><ul className="ticket-list">{done.map(chip)}</ul></details>}
          </>
        )}
        {tab === 'done' && (
          <ol className="history">
            {hist.map((e) => <li key={e.seq || `${e.ts}${e.title}`}><time>{clock(tsOf(e))}</time><span>{describe(e, people)}{e.ref && <button className="link" onClick={() => onOpenDoc(e.ref)}>open</button>}</span></li>)}
            {!hist.length && <li className="muted">Nothing recorded yet.</li>}
          </ol>
        )}
        {tab === 'log' && <LiveLog view={view} people={people} filterPerson={id} compact />}
        {tab === 'numbers' && (
          <>
            {stats ? <dl className="mini-stats"><div><dt>Worked</dt><dd>{hours(stats.seconds)}</dd></div><div><dt>Tokens</dt><dd>{tok(stats.tokens)}</dd></div><div><dt>Runs</dt><dd>{stats.runs}</dd></div><div><dt>Cost</dt><dd>{usd(stats.cost)}</dd></div></dl> : <p className="muted">No finished runs yet.</p>}
            {leave && leave.length > 0 && <p className="muted small">Leave: {leave.map((l) => `${l.from}${l.to && l.to !== l.from ? ` to ${l.to}` : ''}${l.reason ? ` (${l.reason})` : ''}`).join('; ')}</p>}
          </>
        )}
      </div>
    </div>
  );
}
