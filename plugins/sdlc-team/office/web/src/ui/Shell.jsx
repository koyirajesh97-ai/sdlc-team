import React, { useEffect, useMemo, useRef, useState } from 'react';
import { reconnectNow, startReplay, stopReplay, playReplay, seekReplay, setReplaySpeed, replayBounds, dismissNewDay } from '../store.js';
import { chime, notify, askNotifications, unlockAudio, prefs } from '../sound.js';
import { ago, clock, dayClock, nameOf, stories, analytics, hours, tok, usd, t as tsOf, isDone } from '../derive.js';

// ---------- connection (kept apart from teammate presence) ----------
export function ConnectionPill({ conn, now }) {
  let label, cls;
  if (conn.status === 'live') { label = 'Live'; cls = 'live'; }
  else if (conn.status === 'connecting') { label = 'Connecting…'; cls = 'pending'; }
  else {
    const secs = conn.nextRetryAt ? Math.max(0, Math.ceil((conn.nextRetryAt - now) / 1000)) : 0;
    label = secs ? `Reconnecting in ${secs}s` : 'Reconnecting…'; cls = 'down';
  }
  return (
    <div className={`conn conn-${cls}`} role="status" aria-live="polite" title={conn.status === 'live' ? `Connected ${ago(conn.connectedAt, now)}, last heartbeat ${ago(conn.lastHeartbeat, now)}` : conn.error || ''}>
      <span className="conn-dot" aria-hidden="true" />
      <span>{label}</span>
      {conn.status === 'reconnecting' && <button className="link" onClick={reconnectNow}>Retry now</button>}
    </div>
  );
}

export function UsageMeter({ usage, now }) {
  if (!usage || !usage.known) {
    return <div className="usage unknown" title="Install the status line (see /sdlc-team:init) to show the 5-hour and weekly usage windows here. Only Claude Pro and Max plans report them.">Usage limits: not reported</div>;
  }
  const bar = (label, w) => w && w.pct != null ? (
    <div className={`usage-row${w.pct >= 95 ? ' crit' : w.pct >= 80 ? ' warn' : ''}`}>
      <span>{label}</span>
      <span className="meter" role="meter" aria-valuenow={Math.round(w.pct)} aria-valuemin="0" aria-valuemax="100" aria-label={`${label} usage`}><span style={{ width: `${Math.min(100, w.pct)}%` }} /></span>
      <b>{Math.round(w.pct)}%</b>
      {w.resetsAt && <span className="muted">resets {clock(w.resetsAt)}</span>}
    </div>
  ) : null;
  return (
    <div className={`usage${usage.stale ? ' is-stale' : ''}`} title={usage.stale ? `Last reported ${ago(usage.updatedAt, now)}` : ''}>
      {bar('5-hour', usage.five)}{bar('Weekly', usage.seven)}
    </div>
  );
}

export function TopBar({ view, alerts, onBell, bellOpen, sound, setSound, notif, setNotif, onSprint, sideOpen, setSideOpen }) {
  const meta = view.meta || {};
  const [menu, setMenu] = useState(false);
  const sp = useMemo(() => [...view.events].reverse().find((e) => e.type === 'sprint' && /active|started|in_progress/.test((e.data || {}).status || '')) || view.events.filter((e) => e.type === 'sprint').slice(-1)[0], [view.events.length]);
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true" />
        <div><h1>{meta.repo || 'AI office'}</h1><p className="muted small">{dayClock(view.now)}</p></div>
      </div>
      {sp && sp.data && <button className="sprint-pill" onClick={onSprint} title={sp.data.goal || ''}>Sprint {sp.data.number}{sp.data.goal ? <span className="muted"> · {sp.data.goal}</span> : null}</button>}
      <UsageMeter usage={view.presence && view.presence.usage} now={view.now} />
      <div className="top-actions">
        <ConnectionPill conn={view.conn} now={Date.now()} />
        <button className={`bell${alerts.length ? ' has' : ''}`} onClick={onBell} aria-expanded={bellOpen} aria-label={`${alerts.length} waiting on you`}>
          <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1.5a4.5 4.5 0 0 0-4.5 4.5v2.6L2 11h12l-1.5-2.4V6A4.5 4.5 0 0 0 8 1.5ZM6 12.5a2 2 0 0 0 4 0H6Z" /></svg>
          {alerts.length > 0 && <span className="badge">{alerts.length}</span>}
        </button>
        <div className="menu-wrap">
          <button className="icon-btn" aria-label="Settings" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M6.8 1h2.4l.4 1.9 1.3.6 1.7-1 1.7 1.7-1 1.7.6 1.3 1.9.4v2.4l-1.9.4-.6 1.3 1 1.7-1.7 1.7-1.7-1-1.3.6-.4 1.9H6.8l-.4-1.9-1.3-.6-1.7 1-1.7-1.7 1-1.7-.6-1.3L.2 9.2V6.8l1.9-.4.6-1.3-1-1.7 1.7-1.7 1.7 1 1.3-.6L6.8 1ZM8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z" /></svg>
          </button>
          {menu && (
            <div className="menu" role="menu">
              <label className="menu-item"><input type="checkbox" checked={sound} onChange={() => { unlockAudio(); setSound(!sound); if (!sound) chime(); }} /> Sound when the team needs you</label>
              <label className="menu-item"><input type="checkbox" checked={notif === 'granted'} disabled={notif === 'unsupported' || notif === 'denied'} onChange={async () => setNotif(await askNotifications())} /> Desktop notifications{notif === 'denied' ? ' (blocked in the browser)' : ''}</label>
              <label className="menu-item"><input type="checkbox" checked={sideOpen} onChange={() => setSideOpen(!sideOpen)} /> Show the side panel</label>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

// ---------- waiting on you ----------
export function AlertCenter({ alerts, people, mode, open, setOpen, sound }) {
  const [acked, setAcked] = useState(() => new Set(prefs.get('acked', [])));
  const [snoozed, setSnoozed] = useState({});
  const seen = useRef(null);
  const now = Date.now();
  useEffect(() => {
    if (mode !== 'live') return;
    const ids = new Set(alerts.map((a) => a.id));
    if (seen.current) {
      const fresh = alerts.filter((a) => !seen.current.has(a.id) && !acked.has(a.id));
      if (fresh.length) {
        if (sound) chime();
        if (document.hidden || !document.hasFocus()) fresh.forEach((a) => notify(`${nameOf(people, a.from)} needs you`, a.text, a.id));
      }
    }
    seen.current = ids;
    // forget acknowledgements for alerts that are resolved
    const keep = [...acked].filter((id) => ids.has(id));
    if (keep.length !== acked.size) { const s = new Set(keep); setAcked(s); prefs.set('acked', keep); }
  }, [alerts.map((a) => a.id).join('|'), mode]);
  useEffect(() => {
    // snoozed alerts chime again when they come back
    const timers = Object.entries(snoozed).map(([id, until]) => setTimeout(() => { setSnoozed((s) => { const n = { ...s }; delete n[id]; return n; }); if (sound) chime(); }, Math.max(0, until - Date.now())));
    return () => timers.forEach(clearTimeout);
  }, [snoozed]);
  const ack = (id) => { const s = new Set(acked); s.add(id); setAcked(s); prefs.set('acked', [...s]); };
  const popup = mode === 'live' ? alerts.find((a) => !acked.has(a.id) && !(snoozed[a.id] > now)) : null;
  return (
    <>
      {popup && (
        <div className="alert-pop" role="alertdialog" aria-labelledby="alert-title" aria-describedby="alert-text">
          <p className="alert-kicker">{alerts.length > 1 ? `${alerts.length} things are waiting on you` : 'Waiting on you'}</p>
          <h2 id="alert-title">{nameOf(people, popup.from)} needs your answer</h2>
          <p id="alert-text" className="alert-text">{popup.text}</p>
          <p className="muted small">Asked {ago(popup.at, now)}. Reply in your Claude chat; this clears as soon as you answer.</p>
          <div className="alert-actions">
            <button className="btn primary" onClick={() => ack(popup.id)}>Got it</button>
            <button className="btn" onClick={() => setSnoozed((s) => ({ ...s, [popup.id]: Date.now() + 10 * 60e3 }))}>Remind me in 10 min</button>
          </div>
        </div>
      )}
      {open && (
        <div className="bell-menu" role="dialog" aria-label="Waiting on you">
          <header><h3>Waiting on you</h3><button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">✕</button></header>
          {alerts.length ? (
            <ul>{alerts.map((a) => <li key={a.id}><b>{nameOf(people, a.from)}</b> <span className="muted">{ago(a.at, now)}</span><p>{a.text}</p></li>)}</ul>
          ) : <p className="muted">Nothing is waiting on you.</p>}
        </div>
      )}
    </>
  );
}

// ---------- usage windows and team-wide days: break, day off, holiday, new day ----------
export function UsageOverlay({ view, people, newDay }) {
  const u = view.presence && view.presence.usage;
  const team = view.presence && view.presence.team;
  const sum = useMemo(() => summary(view.events), [view.events.length]);
  const [hidden, setHidden] = useState(null);
  if (view.mode !== 'live') return null;
  let panel = null;
  if (u && (u.mode === 'break' || u.mode === 'dayoff')) {
    const w = u.mode === 'break' ? u.five : u.seven;
    const back = (u.limit && u.limit.until) || (w && w.resetsAt);
    const title = u.mode === 'dayoff' ? 'The team has the day off' : 'The team is on a break';
    const why = u.limit ? 'Claude Code reached its usage limit.' : u.mode === 'dayoff' ? `The weekly usage window is at ${Math.round(w.pct)}%.` : `The 5-hour usage window is at ${Math.round(w.pct)}%.`;
    const finishing = u.all ? [] : Object.values(people).filter((p) => p.status === 'working');
    panel = { key: `u-${u.mode}-${back}`, cls: u.mode, title, body: `${why} ${back ? `Work picks up when it resets at ${u.mode === 'dayoff' ? dayClock(back) : clock(back)} (${until(back)}).` : 'Work picks up when the limit resets.'}${finishing.length ? ` Finishing up first: ${finishing.map((p) => p.name).join(', ')}.` : ''}` };
  } else if (team) {
    panel = { key: `t-${team.at}`, cls: team.status === 'off_duty' ? 'dayoff' : 'break', title: team.status === 'off_duty' ? (team.detail || 'The whole team is off') : (team.detail || 'The whole team is on a break'), body: team.until ? `Everyone is back ${dayClock(team.until)}.` : 'Everyone is back when the lead says so.' };
  } else if (newDay && Date.now() - newDay.at < 30 * 60e3) {
    const wip = [...stories(view.events, view.stories).values()].filter((s) => /in_progress|review|testing|uat/.test(s.status));
    panel = { key: `n-${newDay.at}`, cls: 'newday', title: newDay.from === 'dayoff' ? 'A new week starts' : 'Back to work', body: `The usage window reset at ${clock(newDay.at)}. ${wip.length ? `Picking up ${wip.map((s) => s.id).join(', ')}.` : 'The lead is planning the next work.'}`, close: dismissNewDay };
  }
  if (!panel || hidden === panel.key) return null;
  return (
    <div className={`usage-overlay ${panel.cls}`} role="status">
      <div className="uo-head"><h2>{panel.title}</h2><button className="icon-btn" aria-label="Hide" onClick={() => { setHidden(panel.key); if (panel.close) panel.close(); }}>✕</button></div>
      <p>{panel.body}</p>
      <Summary sum={sum} title="Done so far" />
    </div>
  );
}
function until(ms) { const m = Math.max(0, Math.round((ms - Date.now()) / 60000)); return m < 60 ? `in ${m} min` : `in ${Math.floor(m / 60)} h ${m % 60} min`; }
function summary(events) {
  const st = stories(events);
  const a = analytics(events);
  const count = (type, pred = () => true) => events.filter((e) => e.type === type && pred(e)).length;
  return {
    done: [...st.values()].filter((s) => isDone(s.status)).length,
    inProgress: [...st.values()].filter((s) => /in_progress|review|testing|uat/.test(s.status)).length,
    commits: count('commit'), merges: count('merge'), deploys: count('deploy'),
    bugsFixed: count('bug', (e) => /fixed|closed|verified/.test((e.data || {}).status || '')),
    tests: count('test_run'), hours: a.total.seconds, tokens: a.total.tokens, cost: a.total.cost
  };
}
function Summary({ sum, title }) {
  return (
    <div className="summary">
      <h3>{title}</h3>
      <dl>
        <div><dt>Stories done</dt><dd>{sum.done}</dd></div><div><dt>In progress</dt><dd>{sum.inProgress}</dd></div>
        <div><dt>Commits</dt><dd>{sum.commits}</dd></div><div><dt>Merges</dt><dd>{sum.merges}</dd></div>
        <div><dt>Deploys</dt><dd>{sum.deploys}</dd></div><div><dt>Bugs fixed</dt><dd>{sum.bugsFixed}</dd></div>
        <div><dt>Team time</dt><dd>{hours(sum.hours)}</dd></div><div><dt>Tokens</dt><dd>{tok(sum.tokens)}</dd></div>
      </dl>
    </div>
  );
}

// ---------- replay ----------
export function ReplayBar({ replay, live }) {
  const [a, b] = replayBounds();
  if (!replay.on) {
    return (
      <div className="replay-bar">
        <span className="live-mark"><span className="conn-dot" /> Watching live</span>
        <button className="btn" onClick={() => startReplay(Math.max(a, b - 2 * 3600e3))}>Replay the last 2 hours</button>
        <button className="btn ghost" onClick={() => startReplay(a)}>Replay from the start</button>
      </div>
    );
  }
  return (
    <div className="replay-bar is-on">
      <button className="btn primary" onClick={() => playReplay(!replay.playing)}>{replay.playing ? 'Pause' : 'Play'}</button>
      <label className="speed">Speed
        <select value={replay.speed} onChange={(e) => setReplaySpeed(+e.target.value)}>
          {[10, 60, 300, 900].map((s) => <option key={s} value={s}>{s}×</option>)}
        </select>
      </label>
      <input type="range" min={a} max={b} step={1000} value={Math.min(b, Math.max(a, replay.t))} onChange={(e) => seekReplay(+e.target.value)} aria-label="Replay time" />
      <time>{dayClock(replay.t)}</time>
      {replay.liveSince > 0 && <span className="muted small">{replay.liveSince} live update{replay.liveSince === 1 ? '' : 's'} since you started</span>}
      <button className="btn" onClick={stopReplay}>Back to live</button>
    </div>
  );
}
