// Floor plan of the office (metres; x → east, z → south) and where each teammate should be.
// Every spot has an `out` path to the corridor network, so people walk along aisles
// instead of through desks.

export const FLOOR = { x0: -23, x1: 23, z0: -14.5, z1: 15 };
const H = [-4, 4.6, 12];          // horizontal walkways (corridor, aisle between desk rows, south aisle)
const V = [-12.6, 15.6];          // vertical walkways joining them

export const ZONES = {
  yourOffice: { x0: -22.6, x1: -14.2, z0: -14.2, z1: -5.6, label: 'Your office' },
  ceo: { x0: 17.2, x1: 22.6, z0: -3.4, z1: 4.4, label: 'CEO' },
  hr: { x0: -22.6, x1: -14.2, z0: 7, z1: 14.6, label: 'HR' },
  meeting: { x0: -11.8, x1: -2.2, z0: -14.2, z1: -5.6, label: 'Meeting room' },
  standup: { cx: 3, cz: -9.6, r: 2.5, label: 'Standup' },
  kitchen: { x0: 8.4, x1: 22.6, z0: -14.2, z1: -5.6, label: 'Kitchen & lounge' },
  lab: { x0: -22.6, x1: -14.2, z0: -2.4, z1: 6.4, label: 'Test lab' },
  servers: { x0: 17.2, x1: 22.6, z0: 6, z1: 14.6, label: 'Server room' }
};

export const PODS = [[-8.6, 1], [-2.9, 1], [2.8, 1], [8.5, 1], [-8.6, 8.2], [-2.9, 8.2], [2.8, 8.2], [8.5, 8.2]];
const SQUAD_PODS = { lead: [0], product: [0, 4], eng: [1, 2, 3, 5, 6], quality: [5, 6], release: [7, 3], spec: [6, 7, 5], data: [7, 6], exec: [0], hr: [4] };

function deskSeats() {
  const seats = [];
  PODS.forEach(([px, pz], pi) => {
    for (const side of [-1, 1]) for (const dx of [-0.85, 0.85]) {
      const z = pz + side * 1.32;
      const aisle = side < 0 ? (pz < 4 ? -4 : 4.6) : (pz < 4 ? 4.6 : 12);
      seats.push({ key: `desk-${pi}-${side}-${dx}`, pod: pi, pos: [px + dx, z], face: side < 0 ? 0 : Math.PI, out: [[px + dx, aisle]], monitor: [px + dx, pz + side * 0.42], sit: true });
    }
  });
  return seats;
}
export const DESKS = deskSeats();

export const LAB_SEATS = [-0.6, 1.4, 3.4, 5.4].map((z, i) => ({ key: `lab-${i}`, pos: [-19.4, z], face: -Math.PI / 2, out: [[-16.2, z], [-16.2, 4.6]], monitor: [-20.35, z], sit: true, lab: true }));
export const HR_SEATS = [9.4, 12.2].map((z, i) => ({ key: `hr-${i}`, pos: [-19.4, z], face: -Math.PI / 2, out: [[-16.2, z], [-16.2, 12]], monitor: [-20.35, z], sit: true, hr: true }));
export const CEO_SEAT = { key: 'ceo', pos: [21.5, 0.4], face: -Math.PI / 2, out: [[21.5, 2.2], [16.4, 2.2], [15.6, 2.2], [15.6, -4]], monitor: [20.55, 0.4], sit: true, ceo: true };

export const MEETING_SEATS = [
  ...[-8.6, -7, -5.4].map((x) => [x, -11.55, 0]),
  ...[-8.6, -7, -5.4].map((x) => [x, -8.45, Math.PI]),
  [-10.25, -10, Math.PI / 2], [-3.75, -10, -Math.PI / 2]
].map(([x, z, face], i) => ({ key: `meet-${i}`, pos: [x, z], face, out: [[x, -7.1], [-7, -7.1], [-7, -4]], sit: true }));
export const PRESENTER = { key: 'present', pos: [-7, -12.9], face: 0, out: [[-10.9, -12.9], [-10.9, -7.1], [-7, -7.1], [-7, -4]] };

export const STANDUP_SPOTS = Array.from({ length: 14 }, (_, i) => {
  const a = Math.PI * 0.15 + (i / 14) * Math.PI * 2;
  const x = ZONES.standup.cx + Math.cos(a) * ZONES.standup.r, z = ZONES.standup.cz + Math.sin(a) * ZONES.standup.r;
  return { key: `standup-${i}`, pos: [x, z], face: Math.atan2(ZONES.standup.cx - x, ZONES.standup.cz - z), out: [[x, -4]] };
});

const TABLES = [[12.4, -9.4], [16.9, -9.4]];
export const LUNCH_SEATS = TABLES.flatMap(([tx, tz], ti) => [[-1.2, -0.5], [1.2, -0.5], [-1.2, 0.55], [1.2, 0.55]].map(([dx, dz], i) => (
  { key: `lunch-${ti}-${i}`, pos: [tx + dx, tz + dz], face: dx < 0 ? Math.PI / 2 : -Math.PI / 2, out: [[tx + dx * 1.4, -4]], sit: true })));
export const COFFEE_SPOTS = [10.2, 14.65, 19.1].map((x, i) => ({ key: `coffee-${i}`, pos: [x, -12.35], face: 0, out: [[x, -4]] }));
const HIGH_TABLE = [20.6, -8.2];
export const CHAT_SPOTS = [[-0.95, 0], [0.95, 0], [0, -0.95], [0, 0.95], [-0.7, 0.75], [0.7, -0.75]].map(([dx, dz], i) => {
  const x = HIGH_TABLE[0] + dx, z = HIGH_TABLE[1] + dz;
  return { key: `chat-${i}`, pos: [x, z], face: Math.atan2(-dx, -dz), out: [[x + (dx >= 0 ? 0.9 : -0.9), z], [x + (dx >= 0 ? 0.9 : -0.9), -4]] };
});
export const QUEUE_SPOTS = [-8.2, -7.0, -5.8, -4.6, -10.2, -11.4].map((z, i) => ({ key: `queue-${i}`, pos: [-13.1, z], face: -Math.PI / 2, out: [[-13.1, -4]] }));
export const RACK_SPOT = { key: 'racks', pos: [18.6, 7.9], face: Math.PI / 2, out: [[16.6, 7.9], [15.6, 7.9], [15.6, 4.6]] };
export const ENTRANCE = { key: 'entrance', pos: [0.4, 14.7], face: Math.PI, out: [[0.4, 12]] };

export const FURNITURE = { tables: TABLES, highTable: HIGH_TABLE };

// ---------- routing ----------
const nearestH = (z) => H.reduce((a, b) => (Math.abs(b - z) < Math.abs(a - z) ? b : a));
function network(a, b) {
  const az = nearestH(a[1]), bz = nearestH(b[1]);
  if (az === bz) return [[b[0], bz]];
  const lane = V.reduce((best, x) => (Math.abs(a[0] - x) + Math.abs(b[0] - x) < Math.abs(a[0] - best) + Math.abs(b[0] - best) ? x : best));
  return [[lane, az], [lane, bz], [b[0], bz]];
}
export function route(from, to) {
  const fOut = from ? from.out || [] : [];
  const tOut = [...(to.out || [])].reverse();
  const a = fOut.length ? fOut[fOut.length - 1] : from ? from.pos : to.pos;
  const b = tOut.length ? tOut[0] : to.pos;
  const pts = [...fOut, ...network(a, b), ...tOut.slice(1), to.pos];
  return pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.05);
}

// ---------- seat assignment ----------
export function assignSeats(roster) {
  const taken = new Set();
  const seat = {};
  const ceo = roster.find((r) => r.squad === 'exec' || r.id === 'ceo');
  if (ceo) { taken.add(CEO_SEAT.key); seat[ceo.id] = CEO_SEAT; }
  for (const r of roster.filter((x) => x.squad === 'hr' || x.id === 'hr-manager')) { const s = HR_SEATS.find((x) => !taken.has(x.key)); if (s) { taken.add(s.key); seat[r.id] = s; } }
  const qaLike = (r) => /qa|test/i.test(`${r.base || ''} ${r.title || ''} ${r.id}`) && !/security/i.test(`${r.base || ''} ${r.title || ''}`);
  const sorted = [...roster].sort((a, b) => (a.id === 'delivery-lead' ? -1 : b.id === 'delivery-lead' ? 1 : 0));
  for (const r of sorted) {
    if (seat[r.id]) continue;
    if (qaLike(r)) {
      const s = LAB_SEATS.find((x) => !taken.has(x.key));
      if (s) { taken.add(s.key); seat[r.id] = s; continue; }
    }
    const pods = SQUAD_PODS[r.squad] || SQUAD_PODS.eng;
    let s = null;
    for (const p of pods) { s = DESKS.find((d) => d.pod === p && !taken.has(d.key)); if (s) break; }
    if (!s) s = DESKS.find((d) => !taken.has(d.key)) || LAB_SEATS.find((x) => !taken.has(x.key));
    if (s) { taken.add(s.key); seat[r.id] = s; }
  }
  return seat;
}

// ---------- what each person is doing in the office ----------
// The status always comes from presence; the office only chooses *where* to show it.
// Idle teammates may gather for a chat; that is a visual choice and never changes their status.
const CHAT_MINUTES = 8; // idle teammates chat for a few minutes, then go back to their desks

export function placements({ people, seats, meetings, now }) {
  const out = {};
  const used = new Set();
  const take = (list, pred = () => true) => { const s = list.find((x) => !used.has(x.key) && pred(x)); if (s) used.add(s.key); return s; };
  const inMeeting = {};
  for (const m of meetings) if (!m.end) for (const id of m.participants) if (!inMeeting[id]) inMeeting[id] = m;
  const ids = Object.keys(people).sort();
  const idle = [];
  for (const id of ids) {
    const p = people[id];
    if (p.employment === 'offboarded' || p.active === false) continue;
    const desk = seats[id];
    const st = p.status || 'none';
    const detail = `${p.detail || ''}`;
    const act = p.activity || null;
    const m = (st === 'working' || st === 'waiting' || st === 'blocked' || st === 'idle') ? inMeeting[id] : null;
    let spot = desk, pose = 'sit', screen = 'idle', bubble = null, ghost = false, hidden = false;
    if (st === 'off_duty') { spot = ENTRANCE; pose = 'leave'; screen = 'off'; hidden = true; }
    else if (st === 'none') { ghost = true; screen = 'off'; pose = desk && desk.sit ? 'sit' : 'stand'; }
    else if (st === 'waiting') { spot = take(QUEUE_SPOTS) || desk; pose = 'stand'; bubble = { kind: 'waiting', text: 'Needs you' }; screen = 'idle'; }
    else if (m && m.kind === 'standup') { spot = take(STANDUP_SPOTS) || desk; pose = 'stand'; screen = 'idle'; }
    else if (m) {
      if (m.presenter === id && !used.has(PRESENTER.key)) { used.add(PRESENTER.key); spot = PRESENTER; pose = 'present'; }
      else { spot = take(MEETING_SEATS) || take(STANDUP_SPOTS) || desk; pose = spot && spot.sit ? 'sit' : 'stand'; }
      screen = 'idle';
    } else if (st === 'on_break') {
      if (/lunch/i.test(detail)) { spot = take(LUNCH_SEATS) || take(COFFEE_SPOTS) || desk; pose = 'eat'; bubble = { kind: 'break', text: 'Lunch' }; }
      else { spot = take(COFFEE_SPOTS) || take(LUNCH_SEATS) || take(CHAT_SPOTS) || desk; pose = spot && spot.sit ? 'sit' : 'stand'; bubble = { kind: 'break', text: /usage|limit|reset/i.test(detail) ? 'Break' : 'Break' }; }
      screen = 'off';
    } else if (st === 'working') {
      const kind = act && act.kind;
      if (/devops|release/i.test(`${p.base || ''} ${p.title || ''} ${id}`) && /deploy|release|rollout|pipeline/i.test(`${detail} ${act ? act.target : ''}`)) { spot = RACK_SPOT; pose = 'stand'; }
      screen = kind === 'search' || kind === 'fetch' ? 'web' : (kind === 'file' || kind === 'shell' || kind === 'search-code' || /build|implement|fix|code|refactor|test/i.test(detail)) ? 'code' : 'doc';
      pose = spot === RACK_SPOT ? 'stand' : 'type';
    } else if (st === 'blocked') { bubble = { kind: 'blocked', text: 'Blocked' }; screen = 'doc'; pose = 'sit'; }
    else if (st === 'idle') { if (p.since && now - p.since < CHAT_MINUTES * 60e3) idle.push(id); screen = 'idle'; pose = 'lean'; }
    out[id] = { id, spot, pose, screen, bubble, ghost, hidden, desk, status: st };
  }
  // idle teammates pair up for a chat at the high table (two pairs at most); the rest relax at their desks
  const chatters = idle.slice(0, idle.length >= 2 ? Math.min(4, idle.length - (idle.length % 2)) : 0);
  for (const id of chatters) {
    const s = take(CHAT_SPOTS);
    if (s) out[id] = { ...out[id], spot: s, pose: 'chat', bubble: { kind: 'chat', text: '…' } };
  }
  return out;
}
