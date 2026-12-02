import React, { useMemo, useState } from 'react';
import { StatusIcon, StatusChip, Face, RoleTag, Empty, KindIcon } from './common.jsx';
import { STATUS_ORDER, STATUS_LABEL, ago, clock, nameOf, historyFor, describe, analytics, tickets, isDone, toolRows, hours, tok, usd, t as tsOf } from '../derive.js';

const SOURCE_NOTE = { schedule: 'from the schedule', usage: 'usage limit' };

// ---------- left: who is doing what ----------
export function PresenceList({ people, now, stale, staleSince, selected, onSelect, mode }) {
  const list = Object.values(people).filter((p) => p.employment !== 'offboarded' && p.active !== false)
    .sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) || String(a.name).localeCompare(b.name));
  const counts = {};
  for (const p of list) counts[p.status || 'none'] = (counts[p.status || 'none'] || 0) + 1;
  const summary = ['waiting', 'blocked', 'working', 'on_break', 'idle', 'off_duty', 'none'].filter((s) => counts[s]).map((s) => `${counts[s]} ${STATUS_LABEL[s].toLowerCase()}`);
  return (
    <section className="presence" aria-label="Team presence">
      <header className="panel-head">
        <h2>Team</h2>
        <p className="muted small">{summary.join(', ') || 'No teammates yet'}</p>
      </header>
      {stale && mode === 'live' && (
        <p className="stale-note" role="status">Live updates paused {staleSince ? `since ${clock(staleSince)}` : ''}. These are the last known statuses; they refresh as soon as the office reconnects.</p>
      )}
      {mode === 'replay' && <p className="replay-note">Showing the team as it was at {clock(now)}.</p>}
      <ul className="presence-list">
        {list.map((p) => <PresenceRow key={p.id} p={p} now={now} stale={stale && mode === 'live'} selected={selected === p.id} onSelect={onSelect} />)}
      </ul>
      {!list.length && <Empty title="Nobody has joined yet">Start the team with /sdlc-team:idea or /sdlc-team:onboard and people appear here as they are hired.</Empty>}
    </section>
  );
}

function PresenceRow({ p, now, stale, selected, onSelect }) {
  const st = p.status || 'none';
  const task = (p.tasks && p.tasks.length ? p.tasks.map((x) => x.title || x.id).join(' · ') : '') || p.detail || '';
  let when;
  if (st === 'none') when = p.lastKnown ? `Last known: ${STATUS_LABEL[p.lastKnown.status] || p.lastKnown.status}, ${ago(p.lastKnown.at, now)}` : 'No signal yet';
  else when = p.confirmedAt ? `Confirmed ${ago(p.confirmedAt, now)}` : '';
  const src = p.source && SOURCE_NOTE[p.source];
  return (
    <li>
      <button type="button" className={`presence-row st-${st}${selected ? ' is-selected' : ''}${stale ? ' is-stale' : ''}`} onClick={() => onSelect(selected ? null : p.id)} aria-pressed={selected}>
        <Face person={p} />
        <span className="pr-main">
          <span className="pr-name">{p.name}<RoleTag title={p.title} /></span>
          <span className="pr-status"><StatusIcon status={st} size={12} /><b>{STATUS_LABEL[st]}</b>{src && <i> · {src}</i>}{stale && <em className="stale-tag">stale</em>}</span>
          {task && st !== 'off_duty' && <span className="pr-task">{task}{p.tasks && p.tasks.length > 1 ? ` (${p.tasks.length} tasks)` : ''}</span>}
          {p.activity && p.activity.running && <span className="pr-activity"><KindIcon kind={p.activity.kind} />{p.activity.target || p.activity.tool}</span>}
          <span className="pr-when">{when}{p.until && st !== 'working' ? ` · until ${clock(p.until)}` : ''}</span>
        </span>
      </button>
    </li>
  );
}

// ---------- right: live tool and search log ----------
const FILTERS = [['all', 'Everything'], ['search', 'Searches'], ['fetch', 'Web pages'], ['shell', 'Commands'], ['file', 'Files'], ['delegate', 'Hand-offs'], ['question', 'Questions']];
export function LiveLog({ view, people, filterPerson, onClearPerson, compact }) {
  const [kind, setKind] = useState('all');
  const [tab, setTab] = useState('tools');
  const rows = useMemo(() => toolRows(view.tools, view.events, people), [view.tools.length, view.events.length, view.mode === 'replay' ? view.now : 0]);
  const shown = rows.filter((r) => (kind === 'all' || r.kind === kind || (kind === 'file' && r.kind === 'search-code')) && (!filterPerson || r.who === filterPerson)).slice(0, 300);
  const acts = useMemo(() => view.events.filter((e) => !['run', 'usage', 'turn', 'presence', 'heartbeat', 'transcript', 'status'].includes(e.type)).slice(-400).reverse(), [view.events.length, view.mode === 'replay' ? view.now : 0]);
  const shownActs = acts.filter((e) => !filterPerson || e.actor === filterPerson || JSON.stringify(e.data || {}).includes(`"${filterPerson}"`)).slice(0, 200);
  return (
    <section className={`livelog${compact ? ' is-compact' : ''}`} aria-label="Live log">
      <header className="panel-head row">
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'tools'} className={tab === 'tools' ? 'on' : ''} onClick={() => setTab('tools')}>Searches &amp; tools</button>
          <button role="tab" aria-selected={tab === 'activity'} className={tab === 'activity' ? 'on' : ''} onClick={() => setTab('activity')}>Activity</button>
        </div>
      </header>
      {filterPerson && <p className="filter-note">Only {nameOf(people, filterPerson)} <button className="link" onClick={onClearPerson}>Show everyone</button></p>}
      {tab === 'tools' && (
        <>
          <div className="chips" role="group" aria-label="Filter by kind">
            {FILTERS.map(([k, label]) => <button key={k} className={`chip${kind === k ? ' on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>)}
          </div>
          <ol className="log-list">
            {shown.map((r) => (
              <li key={r.key} className={`log-row k-${r.kind}${r.end ? '' : ' is-running'}`}>
                <KindIcon kind={r.kind} />
                <div className="log-main">
                  <div className="log-who">{nameOf(people, r.who)} <span className="muted">{r.tool}</span></div>
                  <div className="log-target" title={r.target}>{r.target || '—'}</div>
                </div>
                <div className="log-meta">
                  <time>{clock(r.start || r.end)}</time>
                  <span>{r.end ? (r.duration != null ? fmtDur(r.duration) : 'done') : <span className="running">running</span>}</span>
                </div>
              </li>
            ))}
          </ol>
          {!shown.length && <Empty title="Nothing here yet">Searches, web pages, commands and file edits appear here the moment a teammate starts them.</Empty>}
        </>
      )}
      {tab === 'activity' && (
        <ol className="log-list acts">
          {shownActs.map((e) => (
            <li key={e.seq || `${e.ts}${e.title}`} className={`act-row t-${e.type}`}>
              <time>{clock(tsOf(e))}</time>
              <div><b>{nameOf(people, e.actor)}</b> {describe(e, people)}</div>
            </li>
          ))}
          {!shownActs.length && <Empty title="No activity yet" />}
        </ol>
      )}
    </section>
  );
}
const fmtDur = (ms) => (ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s` : `${Math.round(ms / 60000)} min`);

// ---------- teammate drawer ----------
export function Drawer({ id, view, people, onClose, onOpenDoc }) {
  const p = people[id];
  const now = view.now;
  const hist = useMemo(() => historyFor(view.events, id, 60), [id, view.events.length, view.mode === 'replay' ? view.now : 0]);
  const stats = useMemo(() => analytics(view.events).list.find((r) => r.id === id), [id, view.events.length]);
  const tks = useMemo(() => [...tickets(view.events).values()].filter((k) => k.owners.includes(id)), [id, view.events.length]);
  if (!p) return null;
  const open = tks.filter((k) => !isDone(k.status));
  const done = tks.filter((k) => isDone(k.status));
  const st = p.status || 'none';
  const leave = view.schedule && view.schedule.people && view.schedule.people[id] && view.schedule.people[id].leave;
  return (
    <aside className="drawer" aria-label={`${p.name} details`}>
      <header className="drawer-head">
        <Face person={p} size={40} />
        <div>
          <h2>{p.name}</h2>
          <p className="muted">{p.title}{p.level && !String(p.title || '').includes(p.level) ? `, level ${p.level}` : ''}</p>
          {p.stack && <p className="muted small">{p.stack}</p>}
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close details">✕</button>
      </header>
      <div className="drawer-body">
        <section>
          <h3>Right now</h3>
          <p className="now-line"><StatusChip status={st} stale={view.stale} /> {st === 'none'
            ? (p.lastKnown ? <span className="muted">Last known {STATUS_LABEL[p.lastKnown.status] || p.lastKnown.status} at {clock(p.lastKnown.at)}{p.lastKnown.detail ? ` — ${p.lastKnown.detail}` : ''}</span> : <span className="muted">No signal from {p.name} yet</span>)
            : <span className="muted">{p.confirmedAt ? `confirmed ${ago(p.confirmedAt, now)}` : ''}{p.until ? `, until ${clock(p.until)}` : ''}</span>}</p>
          {p.detail && st !== 'none' && <p>{p.detail}</p>}
          {p.tasks && p.tasks.length > 0 && <ul className="task-list">{p.tasks.map((x) => <li key={x.id || x.title}><b>{x.id}</b> {x.title}</li>)}</ul>}
          {p.activity && <p className="activity-line"><KindIcon kind={p.activity.kind} /> {p.activity.running ? 'Running' : 'Last'}: <code>{p.activity.target || p.activity.tool}</code> <span className="muted">{ago(p.activity.at, now)}</span></p>}
        </section>
        <section>
          <h3>Tickets</h3>
          {open.length ? <ul className="ticket-list">{open.map((k) => <li key={k.id}><span className={`tk tk-${k.kind}`}>{k.id}</span> {k.title || k.story || ''} <span className="muted">{k.status.replace(/_/g, ' ')}</span></li>)}</ul> : <p className="muted">No open tickets.</p>}
          {done.length > 0 && <details><summary>{done.length} done</summary><ul className="ticket-list">{done.map((k) => <li key={k.id}><span className={`tk tk-${k.kind}`}>{k.id}</span> {k.title}</li>)}</ul></details>}
        </section>
        <section>
          <h3>Numbers</h3>
          {stats ? (
            <dl className="mini-stats">
              <div><dt>Worked</dt><dd>{hours(stats.seconds)}</dd></div>
              <div><dt>Tokens</dt><dd>{tok(stats.tokens)}</dd></div>
              <div><dt>Runs</dt><dd>{stats.runs}</dd></div>
              <div><dt>Cost</dt><dd>{usd(stats.cost)}</dd></div>
            </dl>
          ) : <p className="muted">No finished runs yet.</p>}
          {leave && leave.length > 0 && <p className="muted small">Leave: {leave.map((l) => `${l.from}${l.to && l.to !== l.from ? ` to ${l.to}` : ''}${l.reason ? ` (${l.reason})` : ''}`).join('; ')}</p>}
        </section>
        <section>
          <h3>What {p.name.split(' ')[0]} has done</h3>
          <ol className="history">
            {hist.map((e) => (
              <li key={e.seq || `${e.ts}${e.title}`}>
                <time>{clock(tsOf(e))}</time>
                <span>{describe(e, people)}{e.ref && <button className="link" onClick={() => onOpenDoc(e.ref)}>open</button>}</span>
              </li>
            ))}
          </ol>
          {!hist.length && <p className="muted">Nothing recorded yet.</p>}
        </section>
      </div>
      <LiveLog view={view} people={people} filterPerson={id} onClearPerson={onClose} compact />
    </aside>
  );
}
