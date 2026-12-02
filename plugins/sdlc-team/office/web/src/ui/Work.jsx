import React, { useEffect, useMemo, useState } from 'react';
import { Face, RoleTag, Empty } from './common.jsx';
import { analytics, nameOf, hours, tok, usd, clock, dayClock, ago, t as tsOf, describe } from '../derive.js';
import { markdown } from '../md.js';

async function getJSON(url) { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); }

// ---------- code: branches, commits, pull requests ----------
export function CodeTab() {
  const [br, setBr] = useState(null), [branch, setBranch] = useState(''), [commits, setCommits] = useState(null);
  const [prs, setPrs] = useState({ open: null, closed: null });
  const [err, setErr] = useState(null);
  const load = () => {
    getJSON('/api/git/branches').then((d) => { setBr(d); setBranch((b) => b || d.current || (d.branches[0] && d.branches[0].name) || ''); }).catch(() => setErr('The office server did not answer.'));
    ['open', 'closed'].forEach((s) => getJSON(`/api/prs?state=${s}`).then((d) => setPrs((p) => ({ ...p, [s]: d }))).catch(() => {}));
  };
  useEffect(() => { load(); const i = setInterval(load, 60000); return () => clearInterval(i); }, []);
  useEffect(() => { if (branch) getJSON(`/api/git/commits?branch=${encodeURIComponent(branch)}&limit=60`).then(setCommits).catch(() => setCommits(null)); }, [branch, br && br.branches.length]);
  const local = br ? br.branches.filter((b) => !b.remote) : [];
  const remote = br ? br.branches.filter((b) => b.remote) : [];
  return (
    <div className="code-tab">
      <section className="commits">
        <header className="tab-head">
          <div><h2>Recent commits</h2><p className="muted">One branch at a time. Feature branches are kept after they merge.</p></div>
          {br && br.available && (
            <label className="select">Branch
              <select value={branch} onChange={(e) => setBranch(e.target.value)}>
                <optgroup label="Local">{local.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}</optgroup>
                {remote.length > 0 && <optgroup label="Remote">{remote.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}</optgroup>}
              </select>
            </label>
          )}
        </header>
        {err && <p className="error">{err}</p>}
        {br && !br.available && <Empty title="No git history">{br.reason}</Empty>}
        {commits && commits.available && (
          <ol className="commit-list">
            {commits.commits.map((c) => (
              <li key={c.sha}><code>{c.sha}</code><div><p>{c.subject}</p><p className="muted small">{c.author} · {dayClock(Date.parse(c.date))}{c.refs ? ` · ${c.refs}` : ''}</p></div></li>
            ))}
          </ol>
        )}
        {commits && !commits.available && <p className="muted">{commits.reason}</p>}
      </section>
      <section className="prs">
        <PrList title="Open pull requests" data={prs.open} empty="No open pull requests." />
        <PrList title="Closed and merged" data={prs.closed} empty="Nothing closed yet." />
      </section>
    </div>
  );
}
function PrList({ title, data, empty }) {
  return (
    <div className="pr-col">
      <h2>{title}</h2>
      {data && data.source !== 'github' && <p className="muted small">{data.reason}</p>}
      {data && data.source === 'github' && <p className="muted small">From GitHub, checked {clock(Date.parse(data.fetchedAt))}</p>}
      {data && data.prs.length ? (
        <ul className="pr-list">
          {data.prs.map((p, i) => (
            <li key={p.number || i}>
              <p>{p.number ? <a href={p.url} target="_blank" rel="noopener noreferrer">#{p.number}</a> : null} {p.title}</p>
              <p className="muted small"><code>{p.headRefName}</code>{p.baseRefName ? <> into <code>{p.baseRefName}</code></> : null} · {p.author && (p.author.login || p.author.name)} · {p.mergedAt ? `merged ${dayClock(Date.parse(p.mergedAt))}` : p.closedAt ? `closed ${dayClock(Date.parse(p.closedAt))}` : `opened ${dayClock(Date.parse(p.createdAt))}`}{p.isDraft ? ' · draft' : ''}{p.reviewDecision ? ` · ${p.reviewDecision.toLowerCase().replace(/_/g, ' ')}` : ''}</p>
            </li>
          ))}
        </ul>
      ) : data ? <p className="muted">{empty}</p> : <p className="muted">Loading…</p>}
    </div>
  );
}

// ---------- reports: hours, tokens, budget, headcount ----------
export function Reports({ view, people, onSelect }) {
  const a = useMemo(() => analytics(view.events), [view.events.length, view.mode === 'replay' ? view.now : 0]);
  const staffing = useMemo(() => view.events.filter((e) => ['hire', 'offboard', 'promote', 'learn'].includes(e.type)).slice(-60).reverse(), [view.events.length]);
  const budget = view.budget || {};
  const limit = +(budget.limit_usd ?? budget.monthly_usd ?? budget.total_usd ?? budget.budget_usd ?? 0);
  const maxTok = Math.max(1, ...a.list.map((r) => r.tokens));
  const maxSec = Math.max(1, ...a.list.map((r) => r.seconds));
  const headcount = Object.values(people).filter((p) => p.employment !== 'offboarded' && p.active !== false).length;
  return (
    <div className="reports">
      <header className="tab-head"><div><h2>Team report</h2><p className="muted">Measured from real agent runs: time from start to finish, and tokens from each transcript.</p></div></header>
      <dl className="kpis">
        <div><dt>Team time</dt><dd>{hours(a.total.seconds)}</dd></div>
        <div><dt>Tokens</dt><dd>{tok(a.total.tokens)}</dd></div>
        <div><dt>Estimated cost</dt><dd>{usd(a.total.cost)}</dd></div>
        <div><dt>Agent runs</dt><dd>{a.total.runs}</dd></div>
        <div><dt>Headcount</dt><dd>{headcount}</dd></div>
      </dl>
      {limit > 0 && (
        <div className="budget">
          <p><b>Budget</b> {usd(a.total.cost)} of {usd(limit)} <span className="muted">({Math.round((a.total.cost / limit) * 100)}%)</span></p>
          <span className={`meter${a.total.cost / limit >= 0.9 ? ' crit' : a.total.cost / limit >= 0.75 ? ' warn' : ''}`}><span style={{ width: `${Math.min(100, (a.total.cost / limit) * 100)}%` }} /></span>
        </div>
      )}
      <table className="per-person">
        <thead><tr><th scope="col">Teammate</th><th scope="col">Time worked</th><th scope="col">Tokens</th><th scope="col">Runs</th><th scope="col">Cost</th></tr></thead>
        <tbody>
          {a.list.map((r) => (
            <tr key={r.id}>
              <th scope="row"><button className="who" onClick={() => onSelect(r.id)}><Face person={people[r.id] || { name: r.id }} size={22} /><span>{nameOf(people, r.id)}<RoleTag title={people[r.id] && people[r.id].title} /></span></button></th>
              <td><span className="hbar"><span style={{ width: `${(r.seconds / maxSec) * 100}%` }} /></span>{hours(r.seconds)}</td>
              <td><span className="hbar"><span style={{ width: `${(r.tokens / maxTok) * 100}%` }} /></span>{tok(r.tokens)}</td>
              <td>{r.runs}</td>
              <td>{usd(r.cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!a.list.length && <Empty title="No finished runs yet">Numbers appear when the first teammate finishes a piece of work.</Empty>}
      <h2 className="section-title">Joiners, leavers and promotions</h2>
      <ol className="history wide">
        {staffing.map((e) => <li key={e.seq || e.ts + e.title}><time>{dayClock(tsOf(e))}</time><span>{describe(e, people)}</span></li>)}
      </ol>
      {!staffing.length && <p className="muted">No staffing changes yet.</p>}
    </div>
  );
}

// ---------- documents ----------
export function Docs({ view, openPath, setOpenPath }) {
  const [docs, setDocs] = useState(view.docs || []);
  const [body, setBody] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => { fetch('/api/docs', { cache: 'no-store' }).then((r) => r.json()).then((d) => setDocs(d.docs)).catch(() => {}); }, [view.events.length]);
  useEffect(() => {
    if (!openPath) { setBody(null); return; }
    if (/\.(png|jpe?g|gif|webp|html)$/i.test(openPath)) { setBody({ path: openPath, kind: /html$/i.test(openPath) ? 'html' : 'img' }); return; }
    fetch(`/api/file?path=${encodeURIComponent(openPath)}`, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
      .then((txt) => setBody({ path: openPath, kind: 'md', html: /\.md$/i.test(openPath) ? markdown(txt, openPath) : `<pre>${txt.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>` }))
      .catch(() => setBody({ path: openPath, kind: 'missing' }));
  }, [openPath, view.events.length]);
  const groups = useMemo(() => {
    const g = {};
    for (const d of docs.filter((x) => !q || x.path.toLowerCase().includes(q.toLowerCase()))) {
      const rel = d.path.replace(/^docs\/sdlc\//, ''); const folder = rel.includes('/') ? rel.split('/')[0] : 'General';
      (g[folder] = g[folder] || []).push({ ...d, rel });
    }
    return Object.entries(g).sort(([a], [b]) => (a === 'General' ? -1 : b === 'General' ? 1 : a.localeCompare(b)));
  }, [docs, q]);
  const onClick = (e) => { const a = e.target.closest('a[data-doc]'); if (a) { e.preventDefault(); setOpenPath(a.getAttribute('data-doc')); } };
  return (
    <div className="docs">
      <nav className="doc-list" aria-label="Documents">
        <input type="search" placeholder="Find a document" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a document" />
        {groups.map(([folder, items]) => (
          <details key={folder} open={folder === 'General' || folder === 'architecture' || !!q}>
            <summary>{folder.replace(/-/g, ' ')} <span className="count">{items.length}</span></summary>
            <ul>{items.map((d) => <li key={d.path}><button className={openPath === d.path ? 'on' : ''} onClick={() => setOpenPath(d.path)}>{d.rel.split('/').slice(1).join('/') || d.rel}<span className="muted small">{ago(d.mtime)}</span></button></li>)}</ul>
          </details>
        ))}
        {!docs.length && <p className="muted">No documents yet.</p>}
      </nav>
      <article className="doc-view" onClick={onClick}>
        {!body && <Empty title="Pick a document">The technical specification, stories, test plans, QA evidence and release notes are all here.</Empty>}
        {body && body.kind === 'md' && <><p className="muted small doc-path">{body.path}</p><div className="prose" dangerouslySetInnerHTML={{ __html: body.html }} /></>}
        {body && body.kind === 'img' && <><p className="muted small doc-path">{body.path}</p><img className="evidence-img" src={`/api/file?path=${encodeURIComponent(body.path)}`} alt={`Evidence ${body.path.split('/').pop()}`} /></>}
        {body && body.kind === 'html' && <iframe title={body.path} sandbox="" src={`/api/file?path=${encodeURIComponent(body.path)}`} />}
        {body && body.kind === 'missing' && <Empty title="That document is not there yet">{body.path} has not been written.</Empty>}
      </article>
    </div>
  );
}
