#!/usr/bin/env node
// AI office live server — zero dependencies (Node 18+).
//
// Serves the office web app and streams the team's signals live over Server-Sent Events:
//   GET /api/snapshot           everything the app needs to start (events, tools, presence, usage, roster…)
//   GET /api/stream?since=N     SSE: activity, tool, presence, usage, heartbeat (resumes with Last-Event-ID)
//   GET /api/docs               list of docs under docs/sdlc
//   GET /api/file?path=…        a file under docs/sdlc (text, images; HTML is sandboxed)
//   GET /api/git/branches       local + remote branches
//   GET /api/git/commits?branch=…&limit=…
//   GET /api/prs?state=open|closed   via GitHub CLI (gh) when available, else local merge history
//   GET /api/health
// Binds to 127.0.0.1 only and rejects other Host headers (DNS-rebinding protection).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { localEntry, readLogWindow } from './files.mjs';
import { computePresence } from './presence.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
  return acc;
}, []));
const ROOT = fs.realpathSync(args.root || process.cwd());
const PORT = +(args.port || process.env.SDLC_OFFICE_PORT || 4777);
const HOST = '127.0.0.1';
const SDLC = path.join(ROOT, 'docs', 'sdlc');
const WEB = path.resolve(args.web || path.join(here, '..', 'web', 'dist'));
const FILES = { activity: path.join(SDLC, 'activity.jsonl'), tools: path.join(SDLC, 'live', 'tools.jsonl') };
const POLL_MS = +(args.poll || 1000);
const HEARTBEAT_MS = +(args.heartbeat || 5000);
const VERSION = '4.1.0';
const BOOT_ID = `${Date.now().toString(36)}-${process.pid}`;

// ---------- state ----------
let seq = 0;
const store = { activity: [], tools: [] };
const ring = []; // last broadcast events for resume
const RING_MAX = 8000;
const tails = {};
let usage = null, usageMtime = 0, schedule = null, scheduleMtime = 0, budget = null;
let presence = null, presenceKey = '';
const clients = new Set();

const docStat = (f, type = 'file') => localEntry(ROOT, f, type);
const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
const readDoc = (f) => {
  if (!docStat(f)) return null;
  try { return fs.readFileSync(f, { encoding: 'utf8', flag: flags }); } catch { return null; }
};
function streamFile(res, file, headers) {
  const fd = fs.openSync(file, flags);
  if (!fs.fstatSync(fd).isFile()) {
    fs.closeSync(fd);
    return json(res, 404, { error: 'Not found' });
  }
  const stream = fs.createReadStream(file, { fd });
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  res.writeHead(200, headers);
  return stream.pipe(res);
}
const readJSON = (f) => { try { return JSON.parse(readDoc(f)); } catch { return null; } };
const mtime = (f) => docStat(f)?.mtimeMs ?? 0;

function tail(kind) {
  const { lines, state, reset } = readLogWindow(ROOT, FILES[kind], tails[kind]);
  tails[kind] = state;
  if (reset) store[kind] = [];
  const out = [];
  for (const line of lines) {
    const l = line.trim(); if (!l) continue;
    try { const e = JSON.parse(l); if (e && typeof e === 'object') { e.seq = ++seq; e.stream = kind; store[kind].push(e); out.push(e); } } catch { /* skip bad line */ }
  }
  const cap = kind === 'activity' ? 20000 : 6000;
  if (store[kind].length > cap) store[kind].splice(0, store[kind].length - cap);
  return out;
}

// ---------- roster ----------
const CORE = [
  ['ceo', null, 'Chief Executive Officer', 'exec'], ['hr-manager', null, 'HR Manager', 'hr'],
  ['delivery-lead', null, 'Delivery Lead', 'lead'],
  ['product-owner', null, 'Product Owner', 'product'], ['market-researcher', null, 'Market Researcher', 'product'],
  ['requirements-analyst', null, 'Requirements Analyst', 'product'], ['ux-designer', null, 'UX Designer', 'product'],
  ['uat-tester', null, 'UAT Tester', 'product'], ['solution-architect', null, 'Solution Architect', 'eng'],
  ['developer', null, 'Developer', 'eng'], ['code-reviewer', null, 'Code Reviewer', 'eng'],
  ['qa-engineer', null, 'QA Engineer', 'quality'], ['security-reviewer', null, 'Security Reviewer', 'quality'],
  ['devops-engineer', null, 'DevOps Engineer', 'release'], ['tech-writer', null, 'Tech Writer', 'release']
];
function frontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text || ''); if (!m) return {};
  const o = {};
  m[1].split(/\r?\n/).forEach((l) => { const i = l.indexOf(':'); if (i > 0) o[l.slice(0, i).trim()] = l.slice(i + 1).replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, ''); });
  return o;
}
function profiles() {
  const dir = path.join(SDLC, 'people'); const out = Object.create(null);
  try { for (const f of docStat(dir, 'directory') ? fs.readdirSync(dir) : []) if (f.endsWith('.md')) { const text = readDoc(path.join(dir, f)); if (text === null) continue; const fm = frontMatter(text); const id = fm.id || f.replace(/\.md$/, ''); out[id] = { ...fm, id, path: `docs/sdlc/people/${f}` }; } } catch { /* none */ }
  return out;
}
function roster() {
  const prof = profiles();
  const hired = new Map();
  const anyHire = store.activity.some((e) => e.type === 'hire');
  for (const e of store.activity) {
    const d = e.data || {};
    if (e.type === 'hire') hired.set(String(d.role || e.actor).split(':').pop(), true);
    if (e.type === 'offboard') hired.set(String(d.role || e.actor).split(':').pop(), false);
  }
  const list = [];
  const seen = new Set();
  for (const [id, name, title, squad] of CORE) {
    const p = prof[id] || {};
    const personaOfBase = Object.values(prof).some((x) => x.base === id && x.id !== id);
    if (personaOfBase && !hired.has(id) && id !== 'delivery-lead') continue; // replaced by named personas
    list.push({ id, name: p.name || name || title, title: p.title || title, profile: !!p.name, squad: p.squad || squad, base: p.base || id, active: id === 'delivery-lead' ? true : hired.has(id) ? hired.get(id) : p.name ? p.status !== 'offboarded' : !anyHire, level: p.level || null, stack: p.stack || null });
    seen.add(id);
  }
  for (const p of Object.values(prof)) {
    if (seen.has(p.id)) continue;
    list.push({ id: p.id, name: p.name || p.id, title: p.title || p.base || 'Specialist', squad: p.squad || 'spec', base: p.base || null, active: hired.has(p.id) ? hired.get(p.id) : (p.status ? p.status !== 'offboarded' : true), level: p.level || null, stack: p.stack || null, path: p.path });
    seen.add(p.id);
  }
  const hireInfo = Object.create(null);
  for (const e of store.activity) if (e.type === 'hire') { const d = e.data || {}; hireInfo[String(d.role || d.id || e.actor).split(':').pop()] = d; }
  const pretty = (id) => id.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  for (const [id, on] of hired) if (!seen.has(id)) { const h = hireInfo[id] || {}; list.push({ id, name: h.name || pretty(id), title: h.title || pretty(id), squad: h.squad || 'spec', base: h.base || null, active: on }); }
  return list;
}

// ---------- presence ----------
function recompute(force) {
  const nm = mtime(path.join(SDLC, 'schedule.json')); if (nm !== scheduleMtime) { scheduleMtime = nm; schedule = readJSON(path.join(SDLC, 'schedule.json')); }
  const um = mtime(path.join(SDLC, 'live', 'usage.json')); let usageChanged = false;
  if (um !== usageMtime) { usageMtime = um; usage = readJSON(path.join(SDLC, 'live', 'usage.json')); usageChanged = true; }
  budget = readJSON(path.join(SDLC, 'budget.json'));
  const r = roster();
  const p = computePresence({ events: store.activity, tools: store.tools.slice(-3000), roster: r, schedule, usage, now: Date.now() });
  p.roster = r;
  const key = JSON.stringify({ people: p.people, alerts: p.alerts, usage: p.usage, roster: r });
  if (force || key !== presenceKey) { presenceKey = key; presence = p; broadcast('presence', p); }
  else presence = p;
  if (usageChanged) broadcast('usage', p.usage);
}

// ---------- SSE ----------
function send(res, event, data, id) {
  if (res.writableLength > 1024 * 1024) return res.destroy();
  try { res.write(`${id != null ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* closed */ }
}
function broadcast(event, data, id) { for (const c of clients) send(c, event, data, id); }
function pushEvents(list) {
  for (const e of list) {
    ring.push(e); if (ring.length > RING_MAX) ring.shift();
    broadcast(e.stream === 'tools' ? 'tool' : 'activity', e, e.seq);
  }
}

function poll() {
  const a = tail('activity'), t = tail('tools');
  const all = [...a, ...t].sort((x, y) => x.seq - y.seq);
  if (all.length) pushEvents(all);
  recompute(false);
}

// ---------- git / gh ----------
const run = (cmd, argv, timeout = 6000) => new Promise((resolve) => {
  execFile(cmd, argv, { cwd: ROOT, timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') }));
});
const SAFE_REF = /^(?!-)[A-Za-z0-9._\/@{}^~-]{1,200}$/;
async function branches() {
  const r = await run('git', ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%09%(refname:short)%09%(committerdate:iso-strict)%09%(objectname:short)%09%(subject)', 'refs/heads', 'refs/remotes']);
  if (!r.ok) return { available: false, reason: 'Not a git repository or git is not installed', branches: [] };
  const cur = await run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  const list = r.out.split('\n').filter(Boolean).map((l) => { const [ref, name, date, sha, ...s] = l.split('\t'); return { name, remote: ref.startsWith('refs/remotes/'), date, sha, subject: s.join('\t') }; }).filter((b) => !/\/HEAD$/.test(b.name));
  return { available: true, current: cur.out.trim(), branches: list };
}
async function commits(branch, limit) {
  if (branch && !SAFE_REF.test(branch)) return { available: false, reason: 'Invalid branch name', commits: [] };
  const ref = branch || 'HEAD';
  const ok = await run('git', ['rev-parse', '--verify', '--quiet', ref]);
  if (!ok.ok) return { available: false, reason: `Unknown branch ${ref}`, commits: [] };
  const r = await run('git', ['log', ref, '-n', String(Math.min(+limit || 50, 300)), '--date=iso-strict', '--pretty=format:%h%x1f%an%x1f%ad%x1f%s%x1f%D%x1e']);
  if (!r.ok) return { available: false, reason: r.err.slice(0, 200), commits: [] };
  return { available: true, branch: ref, commits: r.out.split('\x1e').map((x) => x.trim()).filter(Boolean).map((x) => { const [sha, author, date, subject, refs] = x.split('\x1f'); return { sha, author, date, subject, refs }; }) };
}
const prCache = {};
async function prs(state) {
  state = state === 'closed' ? 'closed' : 'open';
  const c = prCache[state];
  if (c && Date.now() - c.at < 60000) return c.data;
  const fields = 'number,title,state,headRefName,baseRefName,author,createdAt,updatedAt,closedAt,mergedAt,url,isDraft,reviewDecision';
  const r = await run('gh', ['pr', 'list', '--state', state, '--limit', '50', '--json', fields], 15000);
  let data;
  if (r.ok) {
    try { data = { available: true, source: 'github', fetchedAt: new Date().toISOString(), prs: JSON.parse(r.out) }; } catch { data = null; }
  }
  if (!data) {
    // fallback: merges the delivery lead recorded locally
    const merges = store.activity.filter((e) => e.type === 'merge').slice(-50).reverse().map((e) => ({ number: null, title: e.title, state: 'MERGED', headRefName: (e.data || {}).branch || '', baseRefName: (e.data || {}).into || '', mergedAt: e.ts, author: { login: e.actor } }));
    data = { available: false, source: 'local', reason: /not found|ENOENT/i.test(r.err) ? 'GitHub CLI (gh) is not installed — showing merges recorded by the team' : 'GitHub CLI not signed in or no GitHub remote — showing merges recorded by the team', fetchedAt: new Date().toISOString(), prs: state === 'closed' ? merges : [] };
  }
  prCache[state] = { at: Date.now(), data };
  return data;
}

// ---------- docs ----------
function listDocs() {
  const out = [];
  const walk = (dir) => {
    let entries = []; try { if (docStat(dir, 'directory')) entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'live') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && /\.(md|html|png|jpe?g|gif|webp|txt|json)$/i.test(e.name) && e.name !== 'dashboard.html') {
        const stat = docStat(p); if (!stat) continue;
        let title = '';
        if (/\.md$/i.test(e.name)) { try { const head = (readDoc(p) || '').slice(0, 4000).replace(/^---\n[\s\S]*?\n---\n/, ''); const m = /^#\s+(.+)$/m.exec(head); title = m ? m[1].trim() : ''; } catch { /* unreadable */ } }
        out.push({ path: path.relative(ROOT, p).split(path.sep).join('/'), title, mtime: stat.mtimeMs, size: stat.size });
      }
    }
  };
  walk(SDLC);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
const TYPES = { '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
function safeDocPath(rel) {
  if (!rel || rel.includes('\0')) return null;
  const abs = path.resolve(ROOT, rel);
  if (!abs.startsWith(SDLC + path.sep)) return null;
  const segments = path.relative(SDLC, abs).split(path.sep);
  if (segments[0] === 'live' || segments.some((segment) => segment.startsWith('.'))) return null;
  return docStat(abs) ? abs : null;
}

// ---------- story documents ----------
const LEGACY = [['01-requirements', 'Requirements'], ['02-ui-spec', 'UX'], ['02-design', 'Technical design'], ['03-build-log', 'Build log'], ['03-pairing', 'Pairing'], ['04-code-review', 'Code review'], ['04-security-review', 'Security review'], ['05-test-report', 'Test results'], ['06-uat-report', 'UAT'], ['06-uat-script', 'UAT script'], ['08-summary', 'Summary'], ['STATUS', 'Status']];
function sections(md) {
  const out = []; let cur = null;
  for (const line of String(md).replace(/\r/g, '').replace(/^---\n[\s\S]*?\n---\n/, '').split('\n')) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) { cur = { title: h[1], body: '' }; out.push(cur); continue; }
    if (cur) cur.body += line + '\n';
  }
  return out.map((x) => ({ title: x.title, body: x.body.replace(/<!--[\s\S]*?-->/g, '').trim() }));
}
function storyFiles() {
  const dir = path.join(SDLC, 'stories'); let names = [];
  try { if (docStat(dir, 'directory')) names = fs.readdirSync(dir).filter((f) => /\.md$/i.test(f)); } catch { /* none */ }
  return names.flatMap((f) => {
    const abs = path.join(dir, f); const text = readDoc(abs);
    if (text === null) return [];
    const fm = frontMatter(text);
    const id = (fm.id && !/#/.test(fm.id) ? fm.id : (/^(S-\d+)/i.exec(f) || [])[1] || f.replace(/\.md$/, '')).toUpperCase();
    const h1 = /^#\s+(.+)$/m.exec(text.replace(/^---\n[\s\S]*?\n---\n/, ''));
    return { id, path: `docs/sdlc/stories/${f}`, file: abs, title: fm.title || (h1 ? (h1[1].toUpperCase().startsWith(id) ? h1[1].slice(id.length).trimStart() : h1[1]) : ''), status: fm.status || '', sprint: fm.sprint || '', size: fm.size || '', priority: fm.priority || '', epic: fm.epic || '', assignees: fm.assignees || '', branch: fm.branch || '', mtime: mtime(abs) };
  });
}
function story(id) {
  id = String(id || '').toUpperCase();
  if (!/^[A-Z]+-\d{1,6}$/.test(id)) return null;
  const doc = storyFiles().find((x) => x.id === id);
  if (doc) {
    const text = readDoc(doc.file) || '';
    const att = path.join(SDLC, 'stories', path.basename(doc.file, '.md'));
    let attachments = []; try { if (docStat(att, 'directory')) attachments = fs.readdirSync(att).filter((f) => docStat(path.join(att, f))).map((f) => `docs/sdlc/stories/${path.basename(att)}/${f}`); } catch { /* none */ }
    const { file, ...meta } = doc;
    return { ...meta, legacy: false, sections: sections(text), attachments };
  }
  // projects from before v4.1 kept one folder per story with a file per phase
  let dirs = []; try { if (docStat(SDLC, 'directory')) dirs = fs.readdirSync(SDLC, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.toLowerCase().startsWith(id.toLowerCase() + '-')); } catch { /* none */ }
  if (!dirs.length) return null;
  const dir = path.join(SDLC, dirs[0].name);
  const secs = [];
  for (const [base, title] of LEGACY) {
    const f = path.join(dir, `${base}.md`);
    const text = readDoc(f);
    if (text !== null) secs.push({ title, body: text.replace(/^#\s.*\n/, '').trim() });
  }
  return { id, path: `docs/sdlc/${dirs[0].name}/`, title: '', legacy: true, sections: secs, attachments: [] };
}

// ---------- http ----------
function snapshot() {
  return {
    meta: { repo: path.basename(ROOT), version: VERSION, bootId: BOOT_ID, serverTime: Date.now(), heartbeatMs: HEARTBEAT_MS },
    lastSeq: seq,
    events: store.activity.slice(-6000),
    tools: store.tools.slice(-2000),
    presence, schedule, budget,
    docs: listDocs()
  };
}
function json(res, code, data) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); }

const server = http.createServer(async (req, res) => {
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) { res.writeHead(403); return res.end('Forbidden host'); }
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const p = url.pathname;
    if (p === '/api/health') return json(res, 200, { ok: true, version: VERSION, bootId: BOOT_ID, clients: clients.size, seq, serverTime: Date.now() });
    if (p === '/api/snapshot') { recompute(false); return json(res, 200, snapshot()); }
    if (p === '/api/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 3000\n\n');
      const since = +(req.headers['last-event-id'] || url.searchParams.get('since') || 0);
      if (since && ring.length && since < ring[0].seq - 1) send(res, 'resync', { reason: 'missed too many events', lastSeq: seq });
      else if (since) for (const e of ring) if (e.seq > since) send(res, e.stream === 'tools' ? 'tool' : 'activity', e, e.seq);
      send(res, 'hello', { serverTime: Date.now(), lastSeq: seq, version: VERSION, bootId: BOOT_ID, heartbeatMs: HEARTBEAT_MS });
      if (presence) send(res, 'presence', presence);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (p === '/api/docs') return json(res, 200, { docs: listDocs() });
    if (p === '/api/stories') return json(res, 200, { stories: storyFiles().map(({ file, ...x }) => x) });
    if (p === '/api/story') { const st = story(url.searchParams.get('id')); return st ? json(res, 200, st) : json(res, 404, { error: 'No story document yet' }); }
    if (p === '/api/file') {
      const abs = safeDocPath(url.searchParams.get('path'));
      if (!abs) return json(res, 404, { error: 'Not found' });
      const ext = path.extname(abs).toLowerCase();
      const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
      if (ext === '.html' || ext === '.svg') headers['Content-Security-Policy'] = 'sandbox; default-src \'none\'; style-src \'unsafe-inline\'; img-src data:';
      return streamFile(res, abs, headers);
    }
    if (p === '/api/git/branches') return json(res, 200, await branches());
    if (p === '/api/git/commits') return json(res, 200, await commits(url.searchParams.get('branch'), url.searchParams.get('limit')));
    if (p === '/api/prs') return json(res, 200, await prs(url.searchParams.get('state')));
    // static app
    let rel = decodeURIComponent(p === '/' ? '/index.html' : p);
    let abs = path.resolve(WEB, '.' + rel);
    if (!localEntry(WEB, abs, 'file')) abs = path.join(WEB, 'index.html');
    if (!localEntry(WEB, abs, 'file')) { res.writeHead(500, { 'Content-Type': 'text/plain' }); return res.end('Office web app not built: run `npm install && npm run build` in office/web'); }
    return streamFile(res, abs, { 'Content-Type': TYPES[path.extname(abs).toLowerCase()] || 'application/octet-stream', 'Cache-Control': abs.endsWith('index.html') ? 'no-store' : 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
  } catch {
    if (!res.headersSent) json(res, 500, { error: 'Office request failed' });
    else res.destroy();
  }
});

// ---------- start ----------
tail('activity'); tail('tools');
for (const e of [...store.activity, ...store.tools].sort((a, b) => a.seq - b.seq)) { ring.push(e); if (ring.length > RING_MAX) ring.shift(); }
recompute(true);
setInterval(poll, POLL_MS);
setInterval(() => broadcast('heartbeat', { serverTime: Date.now(), clients: clients.size }), HEARTBEAT_MS);
server.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}/`;
  console.log(`AI office live at ${url}  (repo: ${ROOT})`);
  if (args.open) {
    const opener = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
    execFile(opener[0], opener[1], () => {});
  }
});
server.on('error', (err) => { console.error(`AI office server: ${err.code === 'EADDRINUSE' ? `port ${PORT} is busy — try --port ${PORT + 1}` : err.message}`); process.exit(1); });
const shutdown = () => { for (const c of clients) { try { c.end(); } catch {} } server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref(); };
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
