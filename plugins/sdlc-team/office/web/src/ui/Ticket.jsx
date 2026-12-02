import React, { useEffect, useMemo, useState } from 'react';
import { Face, RoleTag, Empty } from './common.jsx';
import { stories, tickets, ticketEvents, describe, nameOf, statusText, clock, dayClock, ago, t as tsOf, isDone } from '../derive.js';
import { markdown } from '../md.js';

// Tickets open in a dialog over whatever you are looking at; the address (#ticket=S-013) makes them linkable.
export const openTicket = (id) => { if (id) window.location.hash = `ticket=${encodeURIComponent(id)}`; };
export function useTicketRoute() {
  const read = () => { const m = /ticket=([^&]+)/.exec(window.location.hash); return m ? decodeURIComponent(m[1]) : null; };
  const [id, setId] = useState(read);
  useEffect(() => { const h = () => setId(read()); window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h); }, []);
  const close = () => { history.replaceState(null, '', window.location.pathname + window.location.search); setId(null); };
  return [id, close];
}

const OPEN_BY_DEFAULT = new Set(['Story', 'Acceptance criteria', 'Requirements', 'Summary']);
const EMPTY = /^(\s*\|[^\n]*\|\s*\n?)*$/; // a section with only an empty table header

export function TicketModal({ id, view, people, onClose, onSelectPerson, onOpenDoc }) {
  const [doc, setDoc] = useState(null);
  const [state, setState] = useState('loading');
  const kind = /^QA-/i.test(id) ? 'qa' : /^BUG-/i.test(id) ? 'bug' : 'story';
  const st = useMemo(() => stories(view.events, view.stories).get(id), [id, view.events.length, view.stories]);
  const tk = useMemo(() => tickets(view.events).get(id), [id, view.events.length]);
  const evs = useMemo(() => ticketEvents(view.events, id).slice().reverse(), [id, view.events.length]);
  const qa = useMemo(() => [...tickets(view.events).values()].filter((k) => k.kind === 'qa' && k.story === id), [id, view.events.length]);
  const bugs = useMemo(() => {
    const m = new Map();
    for (const e of view.events) if (e.type === 'bug' && (e.story === id || (e.data || {}).story === id)) m.set((e.data || {}).id || e.title, { id: (e.data || {}).id, title: e.title, status: (e.data || {}).status, severity: (e.data || {}).severity, ref: e.ref });
    return [...m.values()];
  }, [id, view.events.length]);

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        if (kind === 'story') {
          const r = await fetch(`/api/story?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
          if (!live) return;
          if (r.ok) { setDoc(await r.json()); setState('ok'); } else { setDoc(null); setState('missing'); }
        } else {
          const ref = (tk && tk.ref) || (kind === 'qa' ? `docs/sdlc/qa/${id}.md` : `docs/sdlc/bugs/${id}.md`);
          const r = await fetch(`/api/file?path=${encodeURIComponent(ref)}`, { cache: 'no-store' });
          if (!live) return;
          if (r.ok) { setDoc({ path: ref, html: markdown(await r.text(), ref) }); setState('ok'); } else { setDoc(null); setState('missing'); }
        }
      } catch { if (live) setState('error'); }
    };
    load();
    return () => { live = false; };
  }, [id, view.events.length]);

  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);

  const title = (st && st.title) || (doc && doc.title) || (tk && tk.title) || '';
  const status = (st && st.status) || (tk && tk.status) || (doc && doc.status) || '';
  const owners = [...new Set([...(st ? st.assignees : []), ...(tk ? tk.owners : [])])];
  const branch = evs.find((e) => e.type === 'branch');
  const commits = evs.filter((e) => e.type === 'commit').slice(0, 8);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal ticket" role="dialog" aria-modal="true" aria-labelledby="ticket-title">
        <header className="modal-head">
          <div>
            <p className="ticket-id">{id}{st && st.sprint ? ` · Sprint ${st.sprint}` : ''}{st && st.size ? ` · ${st.size}` : ''}{st && st.priority ? ` · ${st.priority}` : ''}</p>
            <h2 id="ticket-title">{title || (kind === 'story' ? 'Untitled story' : id)}</h2>
          </div>
          <span className={`story-status s-${status}`}>{statusText(status)}</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div className="modal-body ticket-body">
          <div className="ticket-main">
            {state === 'loading' && <p className="muted">Loading the ticket…</p>}
            {state === 'missing' && (kind === 'story'
              ? <Empty title="No story document yet">The product owner writes it from the template when the story enters the backlog; the analyst, designer and architect fill in the rest. Until then, the activity on the right is all there is.</Empty>
              : <Empty title="No document for this ticket yet" />)}
            {state === 'ok' && kind === 'story' && doc.sections.filter((x) => x.body && !EMPTY.test(x.body)).map((x) => (
              <details key={x.title} className="ticket-section" open={OPEN_BY_DEFAULT.has(x.title)}>
                <summary>{x.title}</summary>
                <div className="prose" dangerouslySetInnerHTML={{ __html: markdown(x.body, doc.path) }} onClick={(e) => { const a = e.target.closest('a[data-doc]'); if (a) { e.preventDefault(); onOpenDoc(a.getAttribute('data-doc')); } }} />
              </details>
            ))}
            {state === 'ok' && kind === 'story' && doc.legacy && <p className="muted small">From the older per-phase files in {doc.path}. New work goes into one story document.</p>}
            {state === 'ok' && kind !== 'story' && <div className="prose" dangerouslySetInnerHTML={{ __html: doc.html }} />}
          </div>
          <aside className="ticket-side">
            <section>
              <h3>People</h3>
              {owners.length ? owners.map((o) => (
                <button key={o} className="who" onClick={() => onSelectPerson(o)}><Face person={people[o] || { name: nameOf(people, o) }} size={24} /><span>{nameOf(people, o)}<RoleTag title={people[o] && people[o].title} /></span></button>
              )) : <p className="muted">Nobody assigned yet.</p>}
            </section>
            {(branch || commits.length > 0) && (
              <section>
                <h3>Code</h3>
                {branch && <p><code>{(branch.data || {}).name}</code></p>}
                <ul className="plain">{commits.map((c) => <li key={c.seq || c.ts}><code>{(c.data || {}).sha || ''}</code> {c.title}</li>)}</ul>
              </section>
            )}
            {kind === 'story' && (
              <section>
                <h3>QA second inspection</h3>
                {qa.length ? <ul className="plain">{qa.map((q) => (
                  <li key={q.id}><button className="link strong" onClick={() => openTicket(q.id)}>{q.id}</button> <span className={`result r-${q.status}`}>{statusText(q.status)}</span>
                    <span className="muted small"> {q.scenarios ?? '?'} scenarios{q.passed != null ? `, ${q.passed} passed` : ''}{q.failed ? `, ${q.failed} failed` : ''}{q.env ? ` on ${q.env}` : ''}</span>
                    {q.evidence.length > 0 && <div>{q.evidence.slice(0, 4).map((ev) => <button key={ev} className="link evidence" onClick={() => onOpenDoc(ev)}>{ev.split('/').pop()}</button>)}</div>}
                  </li>))}</ul> : <p className="muted">Not inspected on an environment yet.</p>}
              </section>
            )}
            {bugs.length > 0 && (
              <section>
                <h3>Bugs</h3>
                <ul className="plain">{bugs.map((b) => <li key={b.id || b.title}><button className="link strong" onClick={() => b.id && openTicket(b.id)}>{b.id}</button> {b.title} <span className="muted small">{b.severity} · {b.status}</span></li>)}</ul>
              </section>
            )}
            {doc && doc.attachments && doc.attachments.length > 0 && (
              <section><h3>Attachments</h3>{doc.attachments.map((a) => <button key={a} className="link evidence" onClick={() => onOpenDoc(a)}>{a.split('/').pop()}</button>)}</section>
            )}
            <section>
              <h3>Activity</h3>
              <ol className="history">
                {evs.slice(0, 40).map((e) => <li key={e.seq || `${e.ts}${e.title}`}><time>{dayClock(tsOf(e))}</time><span>{e.actor && e.actor !== 'delivery-lead' ? <b>{nameOf(people, e.actor)} </b> : null}{describe(e, people)}</span></li>)}
              </ol>
              {!evs.length && <p className="muted">No activity recorded yet.</p>}
            </section>
            {doc && doc.path && <button className="link" onClick={() => onOpenDoc(doc.path)}>Open the full document</button>}
          </aside>
        </div>
      </div>
    </div>
  );
}
