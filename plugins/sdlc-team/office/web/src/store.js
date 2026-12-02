// Live data store: snapshot + Server-Sent Events, automatic reconnection, replay.
// Connection health and teammate presence are tracked separately on purpose.
import { useSyncExternalStore, useMemo } from 'react';
import { computePresence } from '../../server/presence.mjs';

const listeners = new Set();
let state = {
  conn: { status: 'connecting', attempt: 0, nextRetryAt: null, lastHeartbeat: null, connectedAt: null, lostAt: null, error: null },
  ready: false,
  meta: null,
  lastSeq: 0,
  events: [],
  tools: [],
  presence: null,
  presenceAt: null, // when the server last sent presence
  docs: [],
  stories: [],
  schedule: null,
  budget: null,
  replay: { on: false, t: 0, playing: false, speed: 60, liveSince: 0 },
  newDay: null,
  prevUsageMode: null
};

const emit = () => listeners.forEach((l) => l());
function set(patch) { state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }; emit(); }
export const getState = () => state;
export function useStore(sel = (s) => s) {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => sel(state));
}

// ---------- incoming batching ----------
let queue = { events: [], tools: [] };
let flushTimer = null;
function enqueue(kind, e) {
  queue[kind].push(e);
  if (!flushTimer) flushTimer = setTimeout(flush, 200);
}
function flush() {
  flushTimer = null;
  const q = queue; queue = { events: [], tools: [] };
  if (!q.events.length && !q.tools.length) return;
  if (q.events.some((e) => ['story', 'sprint', 'assign', 'qa_ticket'].includes(e.type))) refreshStories(1500);
  set((s) => {
    const maxSeq = Math.max(s.lastSeq, ...q.events.map((e) => e.seq || 0), ...q.tools.map((e) => e.seq || 0));
    const fresh = (list, have) => { const seen = new Set(have.slice(-500).map((x) => x.seq)); return list.filter((x) => !seen.has(x.seq)); };
    const ev = fresh(q.events, s.events), tl = fresh(q.tools, s.tools);
    return {
      lastSeq: maxSeq,
      events: ev.length ? [...s.events, ...ev].slice(-12000) : s.events,
      tools: tl.length ? [...s.tools, ...tl].slice(-4000) : s.tools,
      replay: s.replay.on ? { ...s.replay, liveSince: s.replay.liveSince + ev.length + tl.length } : s.replay
    };
  });
}

// ---------- story documents (the tickets) ----------
let storyTimer = null;
export function refreshStories(delay = 0) {
  clearTimeout(storyTimer);
  storyTimer = setTimeout(async () => {
    try { const r = await fetch('/api/stories', { cache: 'no-store' }); if (r.ok) set({ stories: (await r.json()).stories || [] }); } catch { /* keep last */ }
  }, delay);
}

// ---------- presence / usage ----------
function applyPresence(p) {
  set((s) => {
    const mode = p && p.usage ? p.usage.mode : null;
    let newDay = s.newDay;
    if ((s.prevUsageMode === 'break' || s.prevUsageMode === 'dayoff') && mode === 'normal') newDay = { at: Date.now(), from: s.prevUsageMode };
    return { presence: p, presenceAt: Date.now(), prevUsageMode: mode, newDay };
  });
}
export const dismissNewDay = () => set({ newDay: null });

// ---------- connection ----------
let es = null, retryTimer = null, watchdog = null, bootId = null;
const BACKOFF = [1000, 2000, 4000, 8000, 15000];

async function loadSnapshot() {
  const r = await fetch('/api/snapshot', { cache: 'no-store' });
  if (!r.ok) throw new Error(`Snapshot failed (${r.status})`);
  const d = await r.json();
  bootId = d.meta && d.meta.bootId;
  set({ ready: true, meta: d.meta, lastSeq: d.lastSeq || 0, events: d.events || [], tools: d.tools || [], docs: d.docs || [], schedule: d.schedule, budget: d.budget });
  if (d.presence) applyPresence(d.presence);
  refreshStories();
}

function setConn(patch) { set((s) => ({ conn: { ...s.conn, ...patch } })); }

function openStream() {
  if (es) { es.close(); es = null; }
  const src = new EventSource(`/api/stream?since=${state.lastSeq}`);
  es = src;
  src.addEventListener('hello', async (m) => {
    const h = JSON.parse(m.data);
    if (bootId && h.bootId && h.bootId !== bootId) { try { await loadSnapshot(); } catch { /* keep last known */ } }
    bootId = h.bootId || bootId;
    setConn({ status: 'live', attempt: 0, nextRetryAt: null, lastHeartbeat: Date.now(), connectedAt: Date.now(), lostAt: null, error: null, heartbeatMs: h.heartbeatMs || 5000 });
  });
  src.addEventListener('activity', (m) => enqueue('events', JSON.parse(m.data)));
  src.addEventListener('tool', (m) => enqueue('tools', JSON.parse(m.data)));
  src.addEventListener('presence', (m) => applyPresence(JSON.parse(m.data)));
  src.addEventListener('heartbeat', () => setConn({ lastHeartbeat: Date.now() }));
  src.addEventListener('resync', () => { loadSnapshot().catch(() => {}); });
  src.onerror = () => { if (es !== src) return; src.close(); es = null; lost('The live connection dropped'); };
}

function lost(reason) {
  const c = state.conn;
  const attempt = (c.status === 'reconnecting' ? c.attempt : 0) + 1;
  const delay = BACKOFF[Math.min(attempt - 1, BACKOFF.length - 1)];
  setConn({ status: 'reconnecting', attempt, nextRetryAt: Date.now() + delay, lostAt: c.lostAt || Date.now(), error: reason });
  clearTimeout(retryTimer);
  retryTimer = setTimeout(reconnect, delay);
}

async function reconnect() {
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    if (!r.ok) throw new Error('Server not ready');
    if (!state.ready) await loadSnapshot();
    openStream();
  } catch (err) {
    lost('The office server is not reachable');
  }
}
export const reconnectNow = () => { clearTimeout(retryTimer); reconnect(); };

export async function start() {
  try { await loadSnapshot(); } catch (err) { setConn({ error: String(err.message || err) }); }
  openStream();
  clearInterval(watchdog);
  watchdog = setInterval(() => {
    const c = state.conn;
    // a half-open connection (sleeping laptop, proxy) sends nothing: treat missing heartbeats as a drop
    if (c.status === 'live' && c.lastHeartbeat && Date.now() - c.lastHeartbeat > (c.heartbeatMs || 5000) * 3) {
      if (es) { es.close(); es = null; }
      lost('No heartbeat from the office server');
    }
    // keep relative times ("confirmed 2m ago") ticking; re-read story documents now and then
    if (Date.now() % 30000 < 1000) refreshStories();
    emit();
  }, 1000);
}

// ---------- replay ----------
let replayTimer = null;
const evTime = (e) => Date.parse(e.ts) || 0;
export function replayBounds() {
  const ev = state.events;
  if (!ev.length) return [Date.now() - 3600e3, Date.now()];
  return [evTime(ev[0]), evTime(ev[ev.length - 1])];
}
export function startReplay(t) {
  const [a] = replayBounds();
  set((s) => ({ replay: { ...s.replay, on: true, t: t ?? a, playing: false, liveSince: 0 } }));
}
export function stopReplay() { clearInterval(replayTimer); set((s) => ({ replay: { ...s.replay, on: false, playing: false } })); }
export function seekReplay(t) { set((s) => ({ replay: { ...s.replay, t } })); }
export function setReplaySpeed(speed) { set((s) => ({ replay: { ...s.replay, speed } })); }
export function playReplay(on) {
  clearInterval(replayTimer);
  set((s) => ({ replay: { ...s.replay, playing: on } }));
  if (!on) return;
  replayTimer = setInterval(() => {
    const [, b] = replayBounds();
    const r = state.replay;
    if (!r.on || !r.playing) { clearInterval(replayTimer); return; }
    const t = Math.min(b, r.t + r.speed * 250);
    set({ replay: { ...r, t, playing: t < b } });
    if (t >= b) clearInterval(replayTimer);
  }, 250);
}

// What the views show: live data, or the world as it was at the replay time.
export function useView() {
  const s = useStore();
  const { replay, events, tools, presence } = s;
  const rt = replay.on ? Math.floor(replay.t / 5000) : 0; // recompute at most every 5 s of replay time
  const replayed = useMemo(() => {
    if (!replay.on) return null;
    const t = replay.t;
    const ev = events.filter((e) => evTime(e) <= t);
    const tl = tools.filter((e) => evTime(e) <= t);
    const p = computePresence({ events: ev, tools: tl, roster: (presence && presence.roster) || [], schedule: s.schedule, usage: null, now: t });
    p.roster = (presence && presence.roster) || [];
    return { events: ev, tools: tl, presence: p, now: t };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replay.on, rt, events.length, tools.length]);
  const connStale = s.conn.status !== 'live';
  if (replayed) return { ...s, ...replayed, mode: 'replay', stale: false };
  return { ...s, now: Date.now(), mode: 'live', stale: connStale };
}
