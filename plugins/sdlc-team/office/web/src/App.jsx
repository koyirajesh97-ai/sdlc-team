import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { useView } from './store.js';
import { people as mergePeople, meetings, activeMeetings, stories, COLUMNS, nameOf } from './derive.js';
import { prefs } from './sound.js';
import { TopBar, AlertCenter, UsageOverlay, ReplayBar } from './ui/Shell.jsx';
import { PresenceList, LiveLog, Drawer } from './ui/People.jsx';
import { SprintBoard, Assignments, Transcripts } from './ui/Boards.jsx';
import { CodeTab, Reports, Docs } from './ui/Work.jsx';
import { Face } from './ui/common.jsx';

const Office3D = lazy(() => import('./office/Office3D.jsx'));
const TABS = [['office', 'Office'], ['sprint', 'Sprint board'], ['assign', 'Assignments'], ['standup', 'Standups'], ['code', 'Code'], ['reports', 'Reports'], ['docs', 'Documents']];

export default function App() {
  const view = useView();
  const [tab, setTab] = useState(() => prefs.get('tab', 'office'));
  const [selected, setSelected] = useState(null);
  const [bell, setBell] = useState(false);
  const [sound, setSoundState] = useState(() => prefs.get('sound', true));
  const [notif, setNotif] = useState(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const [doc, setDoc] = useState(null);
  const setSound = (v) => { setSoundState(v); prefs.set('sound', v); };
  const go = (t) => { setTab(t); prefs.set('tab', t); };
  const openDoc = (path) => { setDoc(path); go('docs'); };

  const people = useMemo(() => mergePeople(view), [view.presence]);
  const alerts = (view.presence && view.presence.alerts) || [];
  const evKey = view.events.length + (view.mode === 'replay' ? view.now : 0);
  const mtgs = useMemo(() => meetings(view.events), [evKey]);
  const live = activeMeetings(mtgs, view.now);
  const board = useMemo(() => { const st = [...stories(view.events).values()]; return COLUMNS.map(([, , re]) => st.filter((s) => re.test(s.status || 'todo')).length); }, [evKey]);
  const lines = {};
  for (const m of live) { const l = m.lines[m.lines.length - 1]; if (l && view.now - l.at < 90e3) lines[l.speaker] = l.text.length > 90 ? `${l.text.slice(0, 88)}…` : l.text; }
  const pres = live.find((m) => m.presenter);
  const presenting = pres ? { topic: pres.topic, name: nameOf(people, pres.presenter) } : null;
  const hour = new Date(view.now).getHours();
  const onDuty = Object.values(people).filter((p) => !['off_duty', 'none'].includes(p.status)).length;
  const night = hour < 7 || hour >= 19 || (Object.keys(people).length > 0 && onDuty === 0);

  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') { setSelected(null); setBell(false); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);
  useEffect(() => { document.title = alerts.length ? `(${alerts.length}) Waiting on you — AI office` : 'AI office'; }, [alerts.length]);

  if (!view.ready && view.conn.status !== 'live') {
    return <div className="boot"><p>{view.conn.error ? `Can't reach the office server: ${view.conn.error}. Start it with sdlc-office.` : 'Opening the office…'}</p></div>;
  }
  const ticker = live.find((m) => m.lines.length);
  return (
    <div className={`app${view.mode === 'replay' ? ' is-replay' : ''}`}>
      <TopBar view={view} people={people} alerts={alerts} onBell={() => setBell(!bell)} bellOpen={bell} sound={sound} setSound={setSound} notif={notif} setNotif={setNotif} />
      <div className="layout">
        <aside className="left"><PresenceList people={people} now={view.now} stale={view.stale} staleSince={view.conn.lostAt} selected={selected} onSelect={setSelected} mode={view.mode} /></aside>
        <main className="center">
          <nav className="tabs" role="tablist" aria-label="Views">
            {TABS.map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => go(k)}>
                {label}{k === 'standup' && live.some((m) => m.kind === 'standup') && <span className="live-tag">Live</span>}
              </button>
            ))}
          </nav>
          <div className="tab-body">
            {tab === 'office' && (
              <div className="office">
                <div className="stage">
                  <Suspense fallback={<div className="stage-loading">Setting up the office…</div>}>
                    <Office3D people={people} meetings={live} now={view.now} night={night} selected={selected} onSelect={setSelected} board={board} lines={lines} presenting={presenting} />
                  </Suspense>
                  <UsageOverlay view={view} people={people} newDay={view.newDay} />
                  {ticker && (
                    <button className="ticker" onClick={() => go('standup')}>
                      <span className="live-tag">Live</span> <b>{ticker.title || ticker.kind}</b>
                      {ticker.lines.slice(-2).map((l, i) => <span key={i} className="tl"><Face person={people[l.speaker] || { name: l.speaker }} size={18} /><b>{nameOf(people, l.speaker).split(' ')[0]}</b> {l.text.length > 110 ? `${l.text.slice(0, 108)}…` : l.text}</span>)}
                    </button>
                  )}
                  <Legend />
                </div>
                <ReplayBar replay={view.replay} />
              </div>
            )}
            {tab === 'sprint' && <SprintBoard view={view} people={people} onSelect={setSelected} onOpenDoc={openDoc} />}
            {tab === 'assign' && <Assignments view={view} people={people} onSelect={setSelected} onOpenDoc={openDoc} />}
            {tab === 'standup' && <Transcripts view={view} people={people} onSelect={setSelected} />}
            {tab === 'code' && <CodeTab />}
            {tab === 'reports' && <Reports view={view} people={people} onSelect={setSelected} />}
            {tab === 'docs' && <Docs view={view} openPath={doc} setOpenPath={setDoc} />}
          </div>
        </main>
        <aside className="right">
          {selected && people[selected]
            ? <Drawer id={selected} view={view} people={people} onClose={() => setSelected(null)} onOpenDoc={openDoc} />
            : <LiveLog view={view} people={people} />}
        </aside>
      </div>
      <AlertCenter alerts={alerts} people={people} mode={view.mode} open={bell} setOpen={setBell} sound={sound} />
    </div>
  );
}

function Legend() {
  return (
    <details className="legend">
      <summary>How to read the office</summary>
      <p>The ring under each person is their status: green working, grey idle, red blocked, amber waiting on you, blue on break. A dashed ring and a faded figure mean no recent signal — they stand where they were last seen.</p>
      <p>People waiting on you queue outside your office. Off-duty teammates leave through the entrance. Idle teammates may chat in the lounge; that does not change their status.</p>
      <p>Drag to turn the model, scroll to zoom, click a person to see what they are doing.</p>
    </details>
  );
}
