// Pure helpers that turn the activity log into boards, histories and numbers.
import { bindRuns, bare, meetingTimeline } from '../../server/presence.mjs';

export const t = (e) => Date.parse(e.ts) || 0;

export const STATUS_ORDER = { waiting: 0, blocked: 1, working: 2, on_break: 3, idle: 4, none: 5, off_duty: 6 };
export const STATUS_LABEL = { working: 'Working', idle: 'Idle', blocked: 'Blocked', waiting: 'Waiting on you', on_break: 'On break', off_duty: 'Off duty', none: 'No current status' };

export function people(view) {
  const p = view.presence || {};
  const roster = p.roster || [];
  const byId = {};
  for (const r of roster) byId[r.id] = { ...r };
  for (const [id, x] of Object.entries(p.people || {})) byId[id] = { ...(byId[id] || { id, name: id, title: '' }), ...x, name: x.name || (byId[id] && byId[id].name) || id, title: x.title || (byId[id] && byId[id].title) || '' };
  return byId;
}
export function nameOf(all, id) {
  if (!id) return '';
  if (id === 'user') return 'You';
  const p = all[bare(id)];
  return p ? p.name : bare(id).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

// ---------- stories, sprints, assignments ----------
const PHASE_STATUS = { requirements: 'in_progress', design: 'in_progress', build: 'in_progress', review: 'review', test: 'testing', uat: 'uat', release: 'released' };
export const COLUMNS = [
  ['todo', 'To do', /^(backlog|todo|ready|planned)$/],
  ['in_progress', 'In progress', /^in_progress$/],
  ['review', 'Review', /^review$/],
  ['testing', 'QA', /^(testing|qa|uat)$/],
  ['done', 'Done', /^(done|released|deployed)$/]
];

export function stories(events, docs = []) {
  const map = new Map();
  const get = (id) => { if (!map.has(id)) map.set(id, { id, title: '', status: '', size: '', assignees: [], phases: {}, updated: 0, qa: [] }); return map.get(id); };
  for (const e of events) {
    const d = e.data || {};
    if (e.type === 'story' && e.story) {
      const s = get(e.story);
      const tt = e.title ? e.title.replace(new RegExp(`^${e.story}[:\\s—-]*`), '').trim() : '';
      if (tt) s.title = tt;
      if (d.status) s.status = d.status;
      if (d.size || d.points) s.size = d.size || d.points;
      if (d.sprint) s.sprint = d.sprint;
      if (d.priority) s.priority = d.priority;
      if (d.epic) s.epic = d.epic;
      s.updated = t(e);
    } else if (e.type === 'phase' && e.story && d.phase) {
      const s = get(e.story);
      s.phases[d.phase] = d.status;
      s.phaseStatus = PHASE_STATUS[d.phase] && (d.phase === 'release' && d.status !== 'done' ? 'uat' : PHASE_STATUS[d.phase]);
      s.updated = t(e);
    } else if (e.type === 'assign' && d.ticket && /^S-/.test(d.ticket)) {
      const s = get(d.ticket);
      if (d.to && !s.assignees.includes(bare(d.to))) s.assignees.push(bare(d.to));
      if (d.title && !s.title) s.title = d.title;
    } else if (e.type === 'status' && e.story && d.agent && d.state === 'working' && !d.bench) {
      const s = get(e.story);
      if (!s.assignees.includes(bare(d.agent))) s.assignees.push(bare(d.agent));
    } else if (e.type === 'qa_ticket' && d.story) {
      const q = get(d.story).qa; if (!q.includes(d.id || e.title)) q.push(d.id || e.title);
    }
  }
  for (const d of docs) {
    const s = get(d.id);
    if (!s.title && d.title) s.title = d.title;
    if (!s.status && d.status) s.status = d.status;
    if (!s.size && d.size) s.size = d.size;
    if (!s.sprint && d.sprint) s.sprint = d.sprint;
    if (d.priority) s.priority = d.priority;
    if (d.epic) s.epic = d.epic;
    s.doc = d.path;
    const fmAssignees = String(d.assignees || '').replace(/[[\]"']/g, '').split(',').map((x) => x.trim()).filter(Boolean);
    for (const a of fmAssignees) if (!s.assignees.includes(a)) s.assignees.push(a);
  }
  for (const s of map.values()) if (!s.status) s.status = s.phaseStatus || 'todo';
  return map;
}

export function sprints(events) {
  const list = new Map();
  for (const e of events) {
    if (e.type !== 'sprint') continue;
    const d = e.data || {};
    const n = d.number ?? d.id; if (n == null) continue;
    const s = list.get(n) || { number: n, status: '', goal: '', stories: [], at: 0 };
    list.set(n, { ...s, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v != null)), at: t(e) });
  }
  const all = [...list.values()].sort((a, b) => a.number - b.number);
  const active = [...all].reverse().find((s) => /active|started|in_progress|review/.test(s.status)) || [...all].reverse().find((s) => !/closed|done|ready/.test(s.status)) || all[all.length - 1] || null;
  const next = active ? all.find((s) => s.number === active.number + 1) || null : null;
  return { all, active, next };
}

export function tickets(events) {
  // Every ticket anyone was assigned: stories, tasks, bugs, QA tickets.
  const map = new Map();
  const get = (id) => { if (!map.has(id)) map.set(id, { id, kind: kindOf(id), title: '', status: 'todo', owners: [], history: [], scenarios: null, evidence: [], story: null, updated: 0 }); return map.get(id); };
  for (const e of events) {
    const d = e.data || {};
    if (e.type === 'assign' && d.ticket) {
      const k = get(d.ticket);
      if (d.title) k.title = d.title;
      if (d.kind) k.kind = d.kind;
      if (d.to) { const to = bare(d.to); if (d.role === 'pair' || d.add) { if (!k.owners.includes(to)) k.owners.push(to); } else k.owners = [to]; }
      if (d.status) k.status = d.status;
      if (d.story) k.story = d.story;
      k.history.push({ at: t(e), to: d.to && bare(d.to), by: e.actor, status: d.status });
      k.updated = t(e);
    } else if (e.type === 'qa_ticket' && d.id) {
      const k = get(d.id);
      k.kind = 'qa'; if (e.title) k.title = e.title;
      if (d.story) k.story = d.story;
      if (d.scenarios != null) k.scenarios = d.scenarios;
      if (d.passed != null) k.passed = d.passed;
      if (d.failed != null) k.failed = d.failed;
      if (d.status) k.status = d.status;
      if (d.env) k.env = d.env;
      if (Array.isArray(d.evidence)) k.evidence = [...new Set([...k.evidence, ...d.evidence])];
      if (d.owner) k.owners = [bare(d.owner)];
      if (e.ref) k.ref = e.ref;
      k.updated = t(e);
    } else if (e.type === 'story' && e.story && map.has(e.story) && (e.data || {}).status) {
      map.get(e.story).status = e.data.status;
    } else if (e.type === 'bug' && d.id && map.has(d.id) && d.status) {
      map.get(d.id).status = d.status;
    }
  }
  return map;
}
function kindOf(id) { return /^QA-/i.test(id) ? 'qa' : /^BUG-/i.test(id) ? 'bug' : /^S-/i.test(id) ? 'story' : 'task'; }
export const isDone = (status) => /^(done|closed|passed|released|deployed|merged|fixed|verified)$/.test(status || '');

// ---------- per-teammate history ----------
const QUIET = new Set(['run', 'usage', 'turn', 'session', 'notification', 'presence']);
export function involves(e, id) {
  const d = e.data || {};
  return bare(e.actor) === id || bare(d.agent || '') === id || bare(d.to || '') === id || bare(d.role || '') === id || bare(d.owner || '') === id
    || (Array.isArray(d.participants) && d.participants.map(bare).includes(id)) || bare(d.speaker || '') === id || bare(d.presenter || '') === id;
}
export function historyFor(events, id, limit = 80) {
  const out = [];
  for (let i = events.length - 1; i >= 0 && out.length < limit; i--) {
    const e = events[i];
    if (QUIET.has(e.type) || e.type === 'transcript') continue;
    if (e.type === 'status' && (e.data || {}).state !== 'working') continue;
    if (involves(e, id)) out.push(e);
  }
  return out;
}

export function describe(e, all) {
  const d = e.data || {};
  const who = (x) => nameOf(all, x);
  switch (e.type) {
    case 'status': return d.state === 'working' ? `Started: ${d.now || e.story || 'work'}` : `${d.state}: ${d.now || ''}`;
    case 'assign': return `${d.ticket} assigned to ${who(d.to)}${d.title ? ` — ${d.title}` : ''}`;
    case 'hire': return `${who(d.id || d.role)} joined${d.title ? ` as ${d.title}` : ''}`;
    case 'offboard': return `${who(d.id || d.role)} left the team${d.reason ? ` — ${d.reason}` : ''}`;
    case 'promote': return `${who(d.id)} promoted to ${d.to}`;
    case 'meeting': return d.state === 'end' ? `${cap(d.kind || 'meeting')} ended` : `${cap(d.kind || 'meeting')}${e.title && e.title.toLowerCase() !== (d.kind || '') ? `: ${e.title}` : ''}`;
    case 'presentation': return `${who(d.presenter || e.actor)} presented ${d.topic || e.title}`;
    case 'qa_ticket': return `${d.id} ${d.status || ''} — ${d.scenarios ?? '?'} scenarios${d.passed != null ? `, ${d.passed} passed` : ''}`;
    default: return e.title || e.type;
  }
}
const cap = (s) => String(s).replace(/^./, (c) => c.toUpperCase()).replace(/_/g, ' ');

// ---------- tools / live log ----------
export function toolRows(tools, events, all) {
  const owners = bindRuns(events);
  const rows = new Map();
  for (const x of tools) {
    const key = x.id || `${x.ts}-${x.tool}-${x.target}`;
    const who = (x.agent_id && owners.get(x.agent_id)) || bare(x.actor || 'delivery-lead');
    const r = rows.get(key) || { key, tool: x.tool, kind: x.kind, target: x.target, who, start: null, end: null, duration: null, seq: x.seq };
    if (x.phase === 'start') r.start = t(x); else { r.end = t(x); r.duration = x.duration_ms ?? null; if (!r.start) r.start = r.end - (x.duration_ms || 0); }
    r.seq = Math.max(r.seq || 0, x.seq || 0);
    rows.set(key, r);
  }
  return [...rows.values()].sort((a, b) => (b.start || b.end) - (a.start || a.end) || b.seq - a.seq);
}

// ---------- analytics ----------
export function analytics(events) {
  const owners = bindRuns(events);
  const per = {};
  const lead = new Map(); // cumulative per session
  const row = (id) => (per[id] = per[id] || { id, runs: 0, seconds: 0, tokens: 0, input: 0, output: 0, cache: 0, cost: 0 });
  for (const e of events) {
    if (e.type !== 'usage') continue;
    const d = e.data || {};
    if (d.cumulative) { lead.set(d.session_id || 'lead', d); continue; }
    const r = row((d.agent_id && owners.get(d.agent_id)) || bare(e.actor));
    r.runs++; r.seconds += +d.duration_s || 0; r.input += +d.input || 0; r.output += +d.output || 0; r.cache += (+d.cache_write || 0) + (+d.cache_read || 0);
    r.tokens += (+d.input || 0) + (+d.output || 0) + (+d.cache_write || 0) + (+d.cache_read || 0); r.cost += +d.cost_usd || 0;
  }
  for (const d of lead.values()) {
    const r = row('delivery-lead');
    r.runs++; r.seconds += +d.duration_s || 0; r.input += +d.input || 0; r.output += +d.output || 0; r.cache += (+d.cache_write || 0) + (+d.cache_read || 0);
    r.tokens += (+d.input || 0) + (+d.output || 0) + (+d.cache_write || 0) + (+d.cache_read || 0); r.cost += +d.cost_usd || 0;
  }
  const list = Object.values(per).sort((a, b) => b.tokens - a.tokens);
  const total = list.reduce((s, r) => ({ runs: s.runs + r.runs, seconds: s.seconds + r.seconds, tokens: s.tokens + r.tokens, cost: s.cost + r.cost }), { runs: 0, seconds: 0, tokens: 0, cost: 0 });
  return { list, total };
}

// ---------- meetings & transcripts ----------
export const meetings = (events, now = Date.now()) => meetingTimeline(events, now);
export const activeMeetings = (list) => list.filter((m) => !m.end);

// ---------- formatting ----------
export function ago(ms, now = Date.now()) {
  if (!ms) return '—';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ${m % 60 ? `${m % 60}m ` : ''}ago`;
  return `${Math.floor(h / 24)}d ago`;
}
export const clock = (ms) => (ms ? new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—');
export const dayClock = (ms) => (ms ? new Date(ms).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '—');
export const tok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n || 0)));
export const hours = (s) => (s >= 3600 ? `${(s / 3600).toFixed(1)} h` : `${Math.round((s || 0) / 60)} min`);
export const usd = (n) => `$${(n || 0).toFixed(n >= 100 ? 0 : 2)}`;
export const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

// ---------- one ticket's history ----------
export function ticketEvents(events, id) {
  const lc = id.toLowerCase();
  return events.filter((e) => {
    const d = e.data || {};
    return e.story === id || d.ticket === id || d.story === id || d.id === id
      || (e.type === 'branch' && String(d.name || '').toLowerCase().includes(`/${lc}`))
      || (e.type === 'merge' && String(d.branch || '').toLowerCase().includes(`/${lc}`))
      || (e.type === 'commit' && (e.story === id || String(e.title || '').includes(id)));
  });
}
export const STORY_STATUS = { backlog: 'Backlog', todo: 'To do', ready: 'To do', planned: 'To do', in_progress: 'In progress', review: 'In review', testing: 'In QA', qa: 'In QA', uat: 'In UAT', done: 'Done', released: 'Released', deployed: 'Deployed' };
export const statusText = (s) => STORY_STATUS[s] || String(s || 'To do').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const MEETING_KIND = { standup: 'Standup', planning: 'Sprint planning', refinement: 'Refinement', review: 'Sprint review', demo: 'Demo', retro: 'Retrospective', kickoff: 'Kickoff', huddle: 'Huddle', 'design-review': 'Design review', 'weekly-review': 'Weekly business review', 'all-hands': 'All hands', '1-1': 'One-to-one', conversation: 'Conversation' };
export const kindText = (k) => MEETING_KIND[k] || String(k || 'Meeting').replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const parseList = (v) => (Array.isArray(v) ? v : String(v || '').replace(/[[\]"']/g, '').split(',')).map((x) => String(x).trim()).filter(Boolean);
