import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { useView } from './store.js';
import { people as mergePeople, meetings, activeMeetings, stories, COLUMNS, nameOf, kindText } from './derive.js';
import { prefs } from './sound.js';
import { TopBar, AlertCenter, UsageOverlay, ReplayBar } from './ui/Shell.jsx';
import { TeamList, LiveLog, Person } from './ui/People.jsx';
import { SprintView, Assignments } from './ui/Boards.jsx';
import { Standups, Meetings } from './ui/Meetings.jsx';
import { TicketModal, useTicketRoute } from './ui/Ticket.jsx';
import { CodeTab, Reports, Docs } from './ui/Work.jsx';
import { Face } from './ui/common.jsx';

const Office3D = lazy(() => import('./office/Office3D.jsx'));
const VIEWS = [
  ['office', 'Office', 'M2 13V6l6-4 6 4v7H2Zm2-1.5h3v-3h2v3h3V6.8L8 4 4 6.8v4.7Z'],
  ['standups', 'Standups', 'M8 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM3 6.5a1.6 1.6 0 1 1 0 3.2 1.6 1.6 0 0 1 0-3.2Zm10 0a1.6 1.6 0 1 1 0 3.2 1.6 1.6 0 0 1 0-3.2ZM5 14c0-2 1.3-3.6 3-3.6s3 1.6 3 3.6H5Z'],
  ['meetings', 'Meetings', 'M2 3h12v8H9l-3 2.5V11H2V3Zm1.5 1.5v5h4v1l1.3-1H12.5v-5h-9Z'],
  ['sprint', 'Sprint & backlog', 'M2 2h3.5v12H2V2Zm4.3 0h3.4v8H6.3V2Zm4.2 0H14v5h-3.5V2Z'],
  ['assign', 'Assignments', 'M5.5 2.5a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4ZM1.8 13c0-2.2 1.6-3.8 3.7-3.8S9.2 10.8 9.2 13H1.8Zm8.4-8.5H14V6h-3.8V4.5Zm0 3H14V9h-3.8V7.5Z'],
  ['code', 'Code', 'M5.2 4 1.5 8l3.7 4 1-1L3.6 8l2.6-3-1-1Zm5.6 0-1 1 2.6 3-2.6 3 1 1 3.7-4-3.7-4Z'],
  ['reports', 'Reports', 'M2 13.5h12V15H2v-1.5ZM3 8h2.5v4.5H3V8Zm3.8-4h2.5v8.5H6.8V4Zm3.7 2H13v6.5h-2.5V6Z'],
  ['docs', 'Documents', 'M4 1.5h5.5L13 5v9.5H4V1.5Zm1.5 1.5v10h6V6H9V3H5.5Z']
];

export default function App() {
  const view = useView();
  const [tab, setTab] = useState(() => { const t = prefs.get('tab', 'office'); return VIEWS.some(([k]) => k === t) ? t : 'office'; });
  const [selected, setSelected] = useState(null);
  const [sideTab, setSideTab] = useState(() => prefs.get('sideTab', 'team'));
  const [sideOpen, setSideOpenState] = useState(() => prefs.get('sideOpen', true));
  const [bell, setBell] = useState(false);
  const [sound, setSoundState] = useState(() => prefs.get('sound', true));
  const [notif, setNotif] = useState(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const [doc, setDoc] = useState(null);
  const [meetingFocus, setMeetingFocus] = useState(null);
  const [ticket, closeTicket] = useTicketRoute();
  const setSound = (v) => { setSoundState(v); prefs.set('sound', v); };
  const setSideOpen = (v) => { setSideOpenState(v); prefs.set('sideOpen', v); };
  const go = (t) => { setTab(t); prefs.set('tab', t); };
  const pickSide = (t) => { setSideTab(t); prefs.set('sideTab', t); };
  const openDoc = (path) => { closeTicket(); setDoc(path); go('docs'); };
  const select = (id) => { setSelected(id); if (id && !sideOpen) setSideOpen(true); };

  const people = useMemo(() => mergePeople(view), [view.presence]);
  const alerts = (view.presence && view.presence.alerts) || [];
  const evKey = `${view.events.length}-${view.mode === 'replay' ? view.now : Math.floor(view.now / 30000)}`;
  const mtgs = useMemo(() => meetings(view.events, view.now), [evKey]);
  const live = activeMeetings(mtgs);
  const board = useMemo(() => { const st = [...stories(view.events, view.stories).values()]; return COLUMNS.map(([, , re]) => st.filter((s) => re.test(s.status || 'todo')).length); }, [evKey, view.stories]);
  const lines = {};
  for (const m of live) { const l = m.lines[m.lines.length - 1]; if (l && view.now - l.at < 90e3) lines[l.speaker] = l.text.length > 90 ? `${l.text.slice(0, 88)}…` : l.text; }
  const pres = live.find((m) => m.presenter);
  const presenting = pres ? { topic: pres.topic, name: nameOf(people, pres.presenter) } : null;
  const hour = new Date(view.now).getHours();
  const onDuty = Object.values(people).filter((p) => !['off_duty', 'none'].includes(p.status)).length;
  const night = hour < 7 || hour >= 19 || (Object.keys(people).length > 0 && onDuty === 0);
  const liveStandup = live.some((m) => m.kind === 'standup');
  const liveMeeting = live.some((m) => m.kind !== 'standup');

  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape' && !ticket) { setSelected(null); setBell(false); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [ticket]);
  useEffect(() => { document.title = alerts.length ? `(${alerts.length}) Waiting on you — AI office` : 'AI office'; }, [alerts.length]);

  if (!view.ready && view.conn.status !== 'live') {
    return <div className="boot"><p>{view.conn.error ? `Can't reach the office server: ${view.conn.error}. Start it with sdlc-office.` : 'Opening the office…'}</p></div>;
  }
  const ticker = live.find((m) => m.lines.length) || live[0];
  return (
    <div className={`app${view.mode === 'replay' ? ' is-replay' : ''}${sideOpen ? '' : ' side-closed'}`}>
      <TopBar view={view} alerts={alerts} onBell={() => setBell(!bell)} bellOpen={bell} sound={sound} setSound={setSound} notif={notif} setNotif={setNotif} onSprint={() => go('sprint')} sideOpen={sideOpen} setSideOpen={setSideOpen} />
      <div className="shell">
        <nav className="sidenav" aria-label="Views">
          {VIEWS.map(([k, label, icon]) => (
            <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => go(k)}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d={icon} /></svg>
              <span>{label}</span>
              {k === 'standups' && liveStandup && <span className="dot-live" title="Live now" />}
              {k === 'meetings' && liveMeeting && <span className="dot-live" title="Live now" />}
            </button>
          ))}
        </nav>
        <main className="main">
          {tab === 'office' && (
            <div className="office">
              <div className="stage">
                <Suspense fallback={<div className="stage-loading">Setting up the office…</div>}>
                  <Office3D people={people} meetings={live} now={view.now} night={night} selected={selected} onSelect={select} board={board} lines={lines} presenting={presenting} />
                </Suspense>
                <UsageOverlay view={view} people={people} newDay={view.newDay} />
                {ticker && (
                  <button className="ticker" onClick={() => { setMeetingFocus(ticker.id); go(ticker.kind === 'standup' ? 'standups' : 'meetings'); }}>
                    <span className="ticker-head"><span className="live-tag">Live</span><b>{ticker.title || kindText(ticker.kind)}</b><span className="muted small">{ticker.participants.length} people</span></span>
                    {ticker.lines.slice(-2).map((l, i) => <span key={i} className="tl"><Face person={people[l.speaker] || { name: nameOf(people, l.speaker) }} size={18} /><span><b>{nameOf(people, l.speaker).split(' ')[0]}</b> {l.text.length > 120 ? `${l.text.slice(0, 118)}…` : l.text}</span></span>)}
                    {!ticker.lines.length && <span className="muted small">Started — waiting for the first person to speak.</span>}
                  </button>
                )}
                <Legend />
              </div>
              <ReplayBar replay={view.replay} />
            </div>
          )}
          {tab === 'standups' && <Standups view={view} people={people} onSelect={select} onOpenDoc={openDoc} />}
          {tab === 'meetings' && <Meetings view={view} people={people} onSelect={select} onOpenDoc={openDoc} focus={meetingFocus} />}
          {tab === 'sprint' && <SprintView view={view} people={people} />}
          {tab === 'assign' && <Assignments view={view} people={people} onSelect={select} />}
          {tab === 'code' && <div className="page"><CodeTab /></div>}
          {tab === 'reports' && <div className="page"><Reports view={view} people={people} onSelect={select} /></div>}
          {tab === 'docs' && <Docs view={view} openPath={doc} setOpenPath={setDoc} />}
        </main>
        {sideOpen && (
          <aside className="side" aria-label={selected ? 'Teammate' : 'Team and live log'}>
            {selected && people[selected] ? (
              <Person id={selected} view={view} people={people} onClose={() => setSelected(null)} onOpenDoc={openDoc} />
            ) : (
              <>
                <div className="side-tabs" role="tablist">
                  <button role="tab" aria-selected={sideTab === 'team'} className={sideTab === 'team' ? 'on' : ''} onClick={() => pickSide('team')}>Team</button>
                  <button role="tab" aria-selected={sideTab === 'log'} className={sideTab === 'log' ? 'on' : ''} onClick={() => pickSide('log')}>Live log</button>
                  <button className="icon-btn" onClick={() => setSideOpen(false)} aria-label="Hide the side panel" title="Hide">»</button>
                </div>
                <div className="side-body">
                  {sideTab === 'team'
                    ? <TeamList people={people} now={view.now} stale={view.stale} staleSince={view.conn.lostAt} selected={selected} onSelect={select} mode={view.mode} />
                    : <LiveLog view={view} people={people} />}
                </div>
              </>
            )}
          </aside>
        )}
        {!sideOpen && <button className="side-open" onClick={() => setSideOpen(true)} aria-label="Show the team and live log">« Team</button>}
      </div>
      {ticket && <TicketModal id={ticket} view={view} people={people} onClose={closeTicket} onSelectPerson={(id) => { closeTicket(); select(id); }} onOpenDoc={openDoc} />}
      <AlertCenter alerts={alerts} people={people} mode={view.mode} open={bell} setOpen={setBell} sound={sound} />
    </div>
  );
}

function Legend() {
  return (
    <details className="legend">
      <summary>How to read the office</summary>
      <p>The ring under each person is their status: green working, grey idle, red blocked, amber waiting on you, blue on break. A faded figure with a dashed ring has sent no recent signal and stands where it was last seen.</p>
      <p>People waiting on you queue outside your office. Meetings fill the meeting room, standups the circle by the whiteboard; when a meeting ends everyone walks back to their desk. Idle people may chat in the lounge for a few minutes. Off-duty people leave by the entrance.</p>
      <p>Drag to turn the model, scroll to zoom, click a person to see what they are doing.</p>
    </details>
  );
}
