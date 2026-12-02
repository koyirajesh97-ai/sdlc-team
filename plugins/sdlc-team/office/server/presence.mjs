// Presence engine for the AI office.
//
// Turns the team's signals into one status per teammate:
//   working · idle · blocked · waiting (waiting on you) · on_break · off_duty · none (no current status)
//
// Rules (see docs/SIGNALS.md):
// - Only explicit signals set a status: agent runs (hooks), the delivery lead's status/presence
//   events, Claude Code notifications, session start/end, your messages, configured schedules and
//   subscription usage windows.
// - Every signal has a freshness window (TTL). When the newest signal is older than its TTL the
//   teammate shows "none" (no current status) and keeps the last known status + timestamp.
// - A quiet activity feed never makes anyone idle or off duty; idle needs an explicit end-of-work
//   signal, off duty needs a schedule, a session end or an explicit event.
// Pure functions only, so it can be unit-tested without files or clocks.

export const STATUSES = ['working', 'idle', 'blocked', 'waiting', 'on_break', 'off_duty', 'none'];
export const LABELS = {
  working: 'Working', idle: 'Idle', blocked: 'Blocked', waiting: 'Waiting on you',
  on_break: 'On break', off_duty: 'Off duty', none: 'No current status'
};
export const DEFAULT_TTL_MIN = { working: 20, idle: 90, blocked: 240, waiting: 240, on_break: 90, off_duty: 720 };
const WAIT_KINDS = new Set(['permission_prompt', 'idle_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input']);

export const bare = (a) => { a = String(a || ''); const i = a.lastIndexOf(':'); return i >= 0 ? a.slice(i + 1) : a; };
const t = (ts) => { const v = Date.parse(ts); return Number.isFinite(v) ? v : 0; };
const MIN = 60 * 1000;

// ---- schedule -------------------------------------------------------------
function localParts(nowMs, tz) {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
    const p = Object.fromEntries(f.formatToParts(new Date(nowMs)).map((x) => [x.type, x.value]));
    const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
    return { date: `${p.year}-${p.month}-${p.day}`, minutes: (+p.hour % 24) * 60 + +p.minute, weekday: wd };
  } catch { return localParts(nowMs, 'UTC'); }
}
const hm = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? +m[1] * 60 + +m[2] : null; };

// Returns {status, reason, window} from the configured schedule, or null when the schedule says "on duty".
export function scheduleStatus(schedule, personId, nowMs) {
  if (!schedule || typeof schedule !== 'object') return null;
  const person = (schedule.people && schedule.people[personId]) || {};
  const tz = person.timezone || schedule.timezone || 'UTC';
  const L = localParts(nowMs, tz);
  const leave = [...(schedule.leave || []).filter((l) => !l.person || l.person === personId), ...(person.leave || [])]
    .find((l) => l.from && l.to && L.date >= l.from && L.date <= l.to);
  if (leave) return { status: 'off_duty', reason: leave.reason || 'On leave', window: `${leave.from} → ${leave.to}` };
  const hol = (schedule.holidays || []).find((h) => h.date === L.date);
  if (hol) return { status: 'off_duty', reason: hol.name || 'Holiday', window: hol.date };
  const workdays = person.workdays || schedule.workdays;
  if (Array.isArray(workdays) && !workdays.includes(L.weekday)) return { status: 'off_duty', reason: 'Day off', window: 'non-working day' };
  const hours = person.hours || schedule.hours;
  if (hours && hm(hours.start) != null && hm(hours.end) != null) {
    if (L.minutes < hm(hours.start) || L.minutes >= hm(hours.end)) return { status: 'off_duty', reason: 'Outside working hours', window: `${hours.start}–${hours.end} ${tz}` };
  }
  const breaks = person.breaks || schedule.breaks || [];
  const b = breaks.find((x) => hm(x.start) != null && hm(x.end) != null && L.minutes >= hm(x.start) && L.minutes < hm(x.end));
  if (b) return { status: 'on_break', reason: b.name || 'Break', window: `${b.start}–${b.end} ${tz}` };
  return null;
}

// ---- usage windows ------------------------------------------------------------
export function usageState(usage, nowMs) {
  if (!usage || typeof usage !== 'object') return { known: false, mode: 'unknown' };
  const w = (o) => (o && o.used_percentage != null ? { pct: +o.used_percentage, resetsAt: o.resets_at ? o.resets_at * 1000 : null } : null);
  const five = w(usage.five_hour), seven = w(usage.seven_day);
  const updated = t(usage.updated_at);
  const live = (x) => x && (!x.resetsAt || x.resetsAt > nowMs);
  const stale = !updated || nowMs - updated > 30 * MIN;
  let mode = 'normal';
  if (live(seven) && seven.pct >= 95) mode = 'dayoff';
  else if (live(five) && five.pct >= 95) mode = 'break';
  else if ((live(five) && five.pct >= 80) || (live(seven) && seven.pct >= 80)) mode = 'warning';
  if (!five && !seven) mode = 'unknown';
  return { known: !!(five || seven), mode, five, seven, updatedAt: updated || null, stale, context: usage.context_used_percentage ?? null };
}

// ---- main ------------------------------------------------------------------------
// input: { events: activity events (sorted or not), tools: tool events, roster: [{id,name,title,squad,active}],
//          schedule, usage, now (ms), ttl: {status: minutes} }
export function computePresence({ events = [], tools = [], roster = [], schedule = null, usage = null, now = Date.now(), ttl = {} } = {}) {
  const TTL = { ...DEFAULT_TTL_MIN, ...((schedule && schedule.presence && schedule.presence.ttl_minutes) || {}), ...ttl };
  const people = new Map();
  const person = (id) => {
    id = bare(id); if (!id || id === 'user' || id === 'unknown') return null;
    if (!people.has(id)) people.set(id, { id, signal: null, runs: new Map(), tasks: new Map(), lastTool: null, confirmedAt: 0, employment: 'active' });
    return people.get(id);
  };
  roster.forEach((r) => { const p = person(r.id); if (p) { p.name = r.name; p.title = r.title; p.squad = r.squad; if (r.active === false) p.employment = 'offboarded'; } });

  // signal = { status, at, source, detail, until }
  const set = (p, status, at, source, detail, until) => {
    if (!p) return;
    p.signal = { status, at, source, detail: detail || '', until: until || null };
    p.confirmedAt = Math.max(p.confirmedAt, at);
  };
  const runOwner = new Map();
  const pending = []; // lead "status working" waiting for a run to bind to (persona mapping)
  const alerts = new Map();
  let lastUserMsg = 0;

  const all = [
    ...events.map((e) => ({ k: 'a', e, at: t(e.ts) })),
    ...tools.map((e) => ({ k: 't', e, at: t(e.ts) }))
  ].filter((x) => x.at).sort((a, b) => a.at - b.at);

  for (const { k, e, at } of all) {
    const d = e.data || {};
    if (k === 't') {
      const p = person((e.agent_id && runOwner.get(e.agent_id)) || e.actor); if (!p) continue;
      p.confirmedAt = Math.max(p.confirmedAt, at);
      p.lastTool = { tool: e.tool, kind: e.kind, target: e.target, phase: e.phase, at, id: e.id };
      if (p.signal && p.signal.status === 'working') p.signal.confirmed = at;
      continue;
    }
    switch (e.type) {
      case 'hire': { const p = person(d.role || e.actor); if (p) { p.employment = 'active'; set(p, 'idle', at, 'lead', 'Joined the team'); } break; }
      case 'offboard': { const p = person(d.role || e.actor); if (p) { p.employment = 'offboarded'; set(p, 'off_duty', at, 'lead', 'Offboarded'); } break; }
      case 'run': {
        if (d.phase !== 'start') break;
        // map a base-agent run to the persona the lead announced (status working with data.base)
        const idx = pending.findIndex((x) => x.base === bare(e.actor) && at - x.at < 10 * MIN);
        let p;
        if (idx >= 0) { p = person(pending[idx].id); pending.splice(idx, 1); } else p = person(e.actor);
        if (!p) break;
        const task = (p.signal && p.signal.status === 'working' && p.signal.detail) || (p.tasks.size ? [...p.tasks.values()].pop().title : 'Working');
        p.runs.set(d.agent_id || `run-${at}`, at);
        if (d.agent_id) runOwner.set(d.agent_id, p.id);
        set(p, 'working', at, 'run', task);
        break;
      }
      case 'usage': {
        if (d.cumulative) break;
        const owner = (d.agent_id && runOwner.get(d.agent_id)) || bare(e.actor);
        const p = person(owner); if (!p) break;
        p.runs.delete(d.agent_id);
        if (!p.runs.size && !(p.signal && ['blocked', 'waiting'].includes(p.signal.status))) set(p, 'idle', at, 'run', 'Finished: ' + ((p.signal && p.signal.detail) || 'task'));
        break;
      }
      case 'status': {
        const p = person(d.agent || e.actor); if (!p) break;
        const st = d.state || 'done';
        const task = d.now || e.title || '';
        if (st === 'working') {
          if (d.base && bare(d.base) !== p.id) pending.push({ id: p.id, base: bare(d.base), at });
          if (Array.isArray(d.tasks)) { p.tasks.clear(); d.tasks.forEach((x, i) => p.tasks.set(x.id || x.story || `t${i}`, { id: x.id || x.story, title: x.title || x.now || String(x), since: at })); }
          else p.tasks.set(d.story || task, { id: d.story || null, title: task, since: at });
          set(p, 'working', at, 'lead', task);
        } else if (st === 'waiting') { set(p, 'waiting', at, 'lead', task); alerts.set(`s-${p.id}`, { id: `s-${p.id}`, at, from: p.id, text: task || 'Needs your decision', kind: 'status' }); }
        else if (st === 'blocked') set(p, 'blocked', at, 'lead', task);
        else if (st === 'idle' || st === 'done') {
          if (d.story) p.tasks.delete(d.story); else p.tasks.clear();
          if (!p.runs.size) set(p, 'idle', at, 'lead', task ? `Finished: ${task}` : 'Finished');
        }
        if (st !== 'waiting') alerts.delete(`s-${p.id}`);
        break;
      }
      case 'presence': {
        const p = person(d.agent || e.actor); if (!p) break;
        const st = String(d.state || '').toLowerCase().replace(/[\s-]/g, '_');
        if (STATUSES.includes(st)) set(p, st, at, 'explicit', d.reason || e.title || '', d.until ? t(d.until) : null);
        if (st === 'waiting') alerts.set(`s-${p.id}`, { id: `s-${p.id}`, at, from: p.id, text: d.reason || e.title || 'Needs your decision', kind: 'status' }); else alerts.delete(`s-${p.id}`);
        break;
      }
      case 'notification': {
        const kind = d.kind || '';
        if (WAIT_KINDS.has(kind)) {
          const p = person(e.actor || 'delivery-lead');
          set(p, 'waiting', at, 'hook', e.title || 'Needs your input');
          alerts.set(`n-${at}`, { id: `n-${at}`, at, from: p ? p.id : 'delivery-lead', text: e.title || 'Claude Code needs your input', kind });
        }
        break;
      }
      case 'question': {
        const p = person(e.actor || 'delivery-lead');
        const key = `q-${e.story || e.title}`;
        if ((d.state || 'open') === 'open' && (!d.to || d.to === 'user')) { set(p, 'waiting', at, 'lead', e.title); alerts.set(key, { id: key, at, from: p ? p.id : 'delivery-lead', text: e.title, kind: 'question' }); }
        else { alerts.delete(key); if (p && p.signal && p.signal.status === 'waiting') set(p, 'working', at, 'lead', 'Continuing after your answer'); }
        break;
      }
      case 'user_message': {
        lastUserMsg = at;
        for (const [key, a] of alerts) if (a.kind !== 'question' && a.kind !== 'status' && a.at <= at) alerts.delete(key);
        const p = person('delivery-lead'); set(p, 'working', at, 'hook', 'Reading your message');
        break;
      }
      case 'turn': {
        const p = person('delivery-lead');
        if (p && !(p.signal && p.signal.status === 'waiting' && p.signal.at >= lastUserMsg)) set(p, 'idle', at, 'hook', 'Finished a turn — ready for your next message');
        break;
      }
      case 'session': {
        if (d.state === 'start') { set(person('delivery-lead'), 'working', at, 'hook', 'Claude Code session started'); break; }
        if (d.state === 'end') {
          for (const p of people.values()) {
            if (p.id === 'delivery-lead') continue;
            if (p.runs.size) { p.runs.clear(); p.signal = { status: 'none', at, source: 'hook', detail: 'Session ended during work', interrupted: true, last: p.signal }; }
          }
          set(person('delivery-lead'), 'off_duty', at, 'hook', `Claude Code session ended${d.reason ? ' (' + d.reason + ')' : ''}`);
          alerts.clear();
        }
        break;
      }
      case 'meeting': {
        const who = (d.participants && d.participants.length ? d.participants : [...people.values()].filter((p) => p.employment === 'active').map((p) => p.id));
        const title = (d.kind ? d.kind[0].toUpperCase() + d.kind.slice(1) : 'Meeting') + (d.topic ? ': ' + d.topic : '');
        if (d.state === 'end') who.forEach((id) => { const p = person(id); if (p && p.signal && p.signal.meeting) set(p, 'idle', at, 'lead', `${title} ended`); });
        else who.forEach((id) => { const p = person(id); if (p && !p.runs.size) { set(p, 'working', at, 'lead', 'In ' + title.toLowerCase()); p.signal.meeting = d.kind || 'meeting'; p.signal.until = d.until ? t(d.until) : at + 30 * MIN; } });
        break;
      }
      default: {
        // other events only confirm that the actor is present; they never set idle/off duty
        const p = person(e.actor); if (p && p.signal && p.signal.status === 'working') p.signal.confirmed = at;
      }
    }
  }

  const us = usageState(usage, now);
  const out = {};
  for (const p of people.values()) {
    const sig = p.signal;
    const conf = sig ? Math.max(sig.at, sig.confirmed || 0, p.runs.size ? p.confirmedAt : 0) : 0;
    let status = 'none', source = null, detail = '', since = null, confirmedAt = conf || null, until = null, lastKnown = null;
    const fresh = (s) => sig && (sig.until ? now < sig.until : now - conf <= (TTL[s] || 60) * MIN);
    const sched = scheduleStatus(schedule, p.id, now);

    if (p.employment === 'offboarded') { status = 'off_duty'; source = 'lead'; detail = 'Offboarded'; since = sig ? sig.at : null; }
    else if (sig && sig.status === 'working' && p.runs.size && fresh('working')) { status = 'working'; source = sig.source; detail = sig.detail; since = sig.at; }
    else if (sig && sig.status !== 'none' && sig.status !== 'idle' && fresh(sig.status)) { status = sig.status; source = sig.source; detail = sig.detail; since = sig.at; until = sig.until; }
    else if (sched) { status = sched.status; source = 'schedule'; detail = `${sched.reason} (${sched.window})`; since = null; confirmedAt = now; }
    else if (us.mode === 'dayoff' && !p.runs.size) { status = 'off_duty'; source = 'usage'; detail = `Weekly usage ${Math.round(us.seven.pct)}% — day off until the window resets`; until = us.seven.resetsAt; confirmedAt = us.updatedAt; }
    else if (us.mode === 'break' && !p.runs.size) { status = 'on_break'; source = 'usage'; detail = `5-hour usage ${Math.round(us.five.pct)}% — break until it resets`; until = us.five.resetsAt; confirmedAt = us.updatedAt; }
    else if (sig && sig.status === 'idle' && fresh('idle')) { status = 'idle'; source = sig.source; detail = sig.detail; since = sig.at; }

    if (status === 'none' && sig) {
      const last = sig.interrupted && sig.last ? sig.last : sig;
      lastKnown = { status: last.status === 'none' ? 'working' : last.status, at: conf || last.at, detail: sig.interrupted ? `${last.detail} — ${sig.detail}` : last.detail, source: last.source };
      confirmedAt = null;
    }
    const current = p.lastTool && (p.lastTool.phase === 'start' || now - p.lastTool.at < 5 * MIN) && status === 'working' ? p.lastTool : null;
    out[p.id] = {
      id: p.id, name: p.name || null, title: p.title || null, squad: p.squad || null, employment: p.employment,
      status, label: LABELS[status], source, detail, since, confirmedAt, until, lastKnown,
      tasks: status === 'working' || status === 'blocked' || status === 'waiting' ? [...p.tasks.values()].slice(-3) : [],
      activity: current ? { tool: current.tool, kind: current.kind, target: current.target, at: current.at, running: current.phase === 'start' } : null,
      activeRuns: p.runs.size,
      schedule: sched
    };
  }
  return { people: out, alerts: [...alerts.values()].sort((a, b) => b.at - a.at), usage: us, computedAt: now };
}

// Map each subagent run (agent_id) to the teammate it was working as. Persona agents
// (.claude/agents/<persona>.md) report their own name; a base agent (e.g. "developer")
// is bound to the persona the lead announced with {"type":"status","data":{"agent","base"}}.
export function bindRuns(events = []) {
  const owners = new Map();
  const pending = [];
  for (const e of events) {
    const d = e.data || {};
    const at = Date.parse(e.ts) || 0;
    if (e.type === 'status' && d.state === 'working' && d.agent && d.base && bare(d.base) !== bare(d.agent)) {
      pending.push({ id: bare(d.agent), base: bare(d.base), at });
    } else if (e.type === 'run' && d.agent_id && (d.phase || 'start') === 'start') {
      const idx = pending.findIndex((x) => x.base === bare(e.actor) && at - x.at < 10 * MIN);
      if (idx >= 0) { owners.set(d.agent_id, pending[idx].id); pending.splice(idx, 1); } else owners.set(d.agent_id, bare(e.actor));
    }
  }
  return owners;
}
