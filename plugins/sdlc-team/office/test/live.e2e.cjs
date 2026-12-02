// End-to-end test of the live office: in-place presence updates, quiet periods, alerts with sound,
// usage breaks, stale data while the server is down, automatic reconnection and uninterrupted replay.
// Needs Playwright and a Chromium/Chrome:  PLAYWRIGHT=/path/to/node_modules/playwright CHROME=/usr/bin/google-chrome node office/test/live.e2e.cjs
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');

const SERVER = path.join(__dirname, '..', 'server', 'server.mjs');
const PORT = 4795;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-e2e-'));
const sd = path.join(root, 'docs', 'sdlc');
fs.mkdirSync(path.join(sd, 'live'), { recursive: true });
fs.mkdirSync(path.join(sd, 'people'), { recursive: true });
const iso = (ms = Date.now()) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const log = (o) => fs.appendFileSync(path.join(sd, 'activity.jsonl'), JSON.stringify({ ts: iso(), ...o }) + '\n');
const person = (id, name, title, squad) => fs.writeFileSync(path.join(sd, 'people', `${id}.md`), `---\nid: ${id}\nname: ${name}\ntitle: ${title}\nbase: developer\nsquad: ${squad}\n---\n`);
person('asha-rao', 'Asha Rao', 'Java Developer II', 'eng');
person('tomas-novak', 'Tomas Novak', 'UI Developer', 'eng');
// a 4-second working window makes the quiet-period check fast
fs.writeFileSync(path.join(sd, 'schedule.json'), JSON.stringify({ presence: { ttl_minutes: { working: 0.07 } } }));
log({ actor: 'delivery-lead', type: 'hire', data: { role: 'asha-rao' } });
log({ actor: 'delivery-lead', type: 'hire', data: { role: 'tomas-novak' } });

let server;
const start = () => new Promise((resolve) => {
  server = spawn(process.execPath, [SERVER, '--root', root, '--port', String(PORT), '--heartbeat', '1000'], { stdio: ['ignore', 'pipe', 'inherit'] });
  server.stdout.once('data', () => resolve());
});
const stop = () => new Promise((resolve) => { server.once('exit', resolve); server.kill('SIGTERM'); });

const results = [];
const check = (name, ok, detail = '') => { results.push([ok, name, detail]); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const row = (page, name) => page.locator('.trow', { hasText: name });

(async () => {
  await start();
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
  await page.addInitScript(() => {
    window.__chimes = 0;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) { const orig = AC.prototype.createOscillator; AC.prototype.createOscillator = function () { window.__chimes++; return orig.call(this); }; }
  });
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForSelector('.trow');
  await page.evaluate(() => { window.__noReload = 'still here'; });
  await page.click('body'); // lets the page play sound

  // 1. status change arrives in place
  log({ actor: 'delivery-lead', type: 'status', data: { agent: 'asha-rao', state: 'working', now: 'Build S-013 CSV export', story: 'S-013' } });
  log({ actor: 'asha-rao', type: 'run', data: { phase: 'start', agent_id: 'e2e-1' } });
  await row(page, 'Asha Rao').filter({ hasText: 'Working' }).waitFor({ timeout: 8000 });
  check('status change shows without reload', (await page.evaluate(() => window.__noReload)) === 'still here');
  check('current task is shown', await row(page, 'Asha Rao').filter({ hasText: 'Build S-013 CSV export' }).count() === 1);

  // 2. quiet period: no further signal → No current status, last known kept (never Idle or Off duty)
  await row(page, 'Asha Rao').filter({ hasText: 'No current status' }).waitFor({ timeout: 15000 });
  const quiet = await row(page, 'Asha Rao').innerText();
  check('quiet period → No current status', /No current status/.test(quiet));
  check('last known status kept with its time', /last seen working (just now|\d+s ago)/.test(quiet), quiet.replace(/\n/g, ' | '));
  check('quiet never shows Idle or Off duty', !/\bIdle\b|Off duty/.test(quiet));
  fs.writeFileSync(path.join(sd, 'schedule.json'), JSON.stringify({})); // back to the normal 20-minute working window

  // 3. explicit break and explicit end of work
  log({ actor: 'delivery-lead', type: 'presence', data: { agent: 'tomas-novak', state: 'on_break', reason: 'Lunch', until: iso(Date.now() + 30 * 60e3) } });
  await row(page, 'Tomas Novak').filter({ hasText: 'On break' }).waitFor({ timeout: 8000 });
  check('explicit break event → On break', true);
  log({ actor: 'asha-rao', type: 'usage', data: { agent_id: 'e2e-1', duration_s: 60 } });
  await row(page, 'Asha Rao').filter({ hasText: 'Idle' }).waitFor({ timeout: 8000 });
  check('run finished → Idle', true);

  // 4. waiting on you → popup with sound, cleared by your reply
  const before = await page.evaluate(() => window.__chimes);
  log({ actor: 'delivery-lead', type: 'question', title: 'Deploy v0.3 to the shared dev server?', data: { state: 'open', to: 'user' } });
  await page.getByRole('alertdialog').waitFor({ timeout: 8000 });
  check('alert pops up', (await page.getByRole('alertdialog').innerText()).includes('Deploy v0.3'));
  check('alert plays a sound', (await page.evaluate(() => window.__chimes)) > before);
  log({ actor: 'user', type: 'user_message', title: 'yes, go ahead' });
  log({ actor: 'delivery-lead', type: 'question', title: 'Deploy v0.3 to the shared dev server?', data: { state: 'answered' } });
  await page.getByRole('alertdialog').waitFor({ state: 'detached', timeout: 8000 });
  check('answer clears the alert', true);

  // 5. usage window at 95%+ → break overlay; reset → back to work
  fs.writeFileSync(path.join(sd, 'live', 'usage.json'), JSON.stringify({ updated_at: iso(), five_hour: { used_percentage: 96, resets_at: Math.floor(Date.now() / 1000) + 3600 }, seven_day: { used_percentage: 40, resets_at: Math.floor(Date.now() / 1000) + 86400 * 3 } }));
  await page.locator('.usage-overlay', { hasText: 'on a break' }).waitFor({ timeout: 8000 });
  check('5-hour usage ≥95% → team break with summary', await page.locator('.usage-overlay .summary').count() === 1);
  fs.writeFileSync(path.join(sd, 'live', 'usage.json'), JSON.stringify({ updated_at: iso(), five_hour: { used_percentage: 3, resets_at: Math.floor(Date.now() / 1000) + 5 * 3600 }, seven_day: { used_percentage: 41 } }));
  await page.locator('.usage-overlay', { hasText: 'Back to work' }).waitFor({ timeout: 8000 });
  check('window reset → new day banner', true);
  await page.locator('.usage-overlay').getByRole('button', { name: 'Hide' }).click();

  // 6. replay is not interrupted by live updates
  await page.getByRole('button', { name: 'Replay from the start' }).click();
  await page.locator('.replay-bar.is-on').waitFor();
  const t0 = await page.locator('.replay-bar time').innerText();
  log({ actor: 'delivery-lead', type: 'status', data: { agent: 'tomas-novak', state: 'working', now: 'Filters UI' } });
  log({ actor: 'tomas-novak', type: 'run', data: { phase: 'start', agent_id: 'e2e-2' } });
  await page.locator('.replay-bar', { hasText: 'live update' }).waitFor({ timeout: 8000 });
  check('replay keeps its position while live events arrive', (await page.locator('.replay-bar time').innerText()) === t0 && await page.locator('.replay-bar.is-on').count() === 1);
  await page.getByRole('button', { name: 'Back to live' }).click();
  await row(page, 'Tomas Novak').filter({ hasText: 'Working' }).waitFor({ timeout: 8000 });
  check('back to live shows the update that arrived during replay', true);

  // 6b. meetings: live transcript in the Meetings view, a clean end, people released
  log({ actor: 'delivery-lead', type: 'meeting', title: 'Sprint 2 planning', data: { kind: 'planning', id: 'plan-e2e', participants: ['asha-rao', 'tomas-novak'] } });
  await page.locator('.sidenav button', { hasText: 'Meetings' }).click();
  await page.locator('.split-main h2', { hasText: 'Sprint 2 planning' }).waitFor({ timeout: 8000 });
  check('a meeting shows as live while open', await page.locator('.split-main .live-tag').count() >= 1);
  log({ actor: 'asha-rao', type: 'transcript', data: { meeting: 'plan-e2e', speaker: 'asha-rao', text: 'I can take the export story.' } });
  await page.locator('.lines li', { hasText: 'I can take the export story.' }).waitFor({ timeout: 8000 });
  check('transcript lines stream into the open meeting', true);
  log({ actor: 'delivery-lead', type: 'meeting', data: { kind: 'planning', state: 'end' } });
  await page.locator('.split-main', { hasText: 'Ended' }).waitFor({ timeout: 8000 });
  check('ending a meeting (by kind, no id) closes it', await page.locator('.split-main .live-tag').count() === 0);
  await page.locator('.sidenav button', { hasText: 'Standups' }).click();
  check('standups are separate from other meetings', await page.locator('.split-list', { hasText: 'Sprint 2 planning' }).count() === 0);
  await page.locator('.sidenav button', { hasText: 'Office' }).click();
  await row(page, 'Asha Rao').filter({ hasText: 'Idle' }).waitFor({ timeout: 8000 });
  check('people leave the meeting when it ends', true);

  // 6c. a story opens as a ticket dialog, not a page change
  log({ actor: 'product-owner', type: 'sprint', data: { number: 2, status: 'active', goal: 'Approvals', stories: ['S-101'] } });
  log({ actor: 'product-owner', type: 'story', title: 'S-101 Approve exports', story: 'S-101', data: { status: 'in_progress', size: 'S' } });
  fs.mkdirSync(path.join(sd, 'stories'), { recursive: true });
  fs.writeFileSync(path.join(sd, 'stories', 'S-101-approve-exports.md'), '---\nid: S-101\ntitle: Approve exports\nstatus: in_progress\nsprint: 2\n---\n\n# S-101 Approve exports\n\n## Story\nAs a supervisor I approve exports.\n\n## Acceptance criteria\n- AC-1.1 Given an export, when I approve it, then it is released.\n');
  await page.locator('.sidenav button', { hasText: 'Sprint' }).click();
  await page.locator('.card', { hasText: 'S-101' }).click({ timeout: 8000 });
  await page.getByRole('dialog').waitFor({ timeout: 8000 });
  check('a story opens in a dialog with its requirements', (await page.getByRole('dialog').innerText()).includes('AC-1.1') && await page.locator('.sidenav button.on', { hasText: 'Sprint' }).count() === 1);
  await page.keyboard.press('Escape');
  await page.locator('.switcher button', { hasText: 'Backlog' }).click();
  check('the backlog is one click away', await page.locator('.page-head h1', { hasText: 'Backlog' }).count() === 1);
  await page.locator('.sidenav button', { hasText: 'Office' }).click();

  // 6d. a team-wide holiday and a usage limit put everyone off / on a break
  log({ actor: 'delivery-lead', type: 'presence', title: 'Company holiday', data: { agent: '*', state: 'off_duty', reason: 'Company holiday', until: iso(Date.now() + 3600e3) } });
  await page.locator('.usage-overlay', { hasText: 'Company holiday' }).waitFor({ timeout: 8000 });
  check('a team-wide holiday shows for everyone', await row(page, 'Asha Rao').filter({ hasText: 'Off duty' }).count() === 1);
  log({ actor: 'delivery-lead', type: 'presence', data: { agent: '*', state: 'working' } });
  log({ actor: 'delivery-lead', type: 'limit', title: 'Usage limit reached', data: { state: 'reached', kind: 'rate_limit' } });
  await page.locator('.usage-overlay', { hasText: 'usage limit' }).waitFor({ timeout: 8000 });
  check('a usage limit puts everyone on a break, even mid-run', await row(page, 'Tomas Novak').filter({ hasText: 'On break' }).count() === 1);
  log({ actor: 'delivery-lead', type: 'notification', data: { kind: 'quota_auto_resume_fired' } });
  await page.locator('.usage-overlay', { hasText: 'usage limit' }).waitFor({ state: 'detached', timeout: 8000 });
  check('the break ends when work resumes', true);

  // 7. connection drops → last known statuses stay, marked stale; then automatic reconnection
  await stop();
  await page.locator('.conn-down').waitFor({ timeout: 8000 });
  check('connection indicator shows the drop', true);
  check('statuses stay visible', await row(page, 'Tomas Novak').filter({ hasText: 'Working' }).count() === 1);
  check('statuses are labelled stale', await page.locator('.note.warn').count() === 1 && await page.locator('.stale-tag').count() >= 1);
  log({ actor: 'delivery-lead', type: 'status', data: { agent: 'tomas-novak', state: 'blocked', now: 'Waiting for design tokens' } });
  await start();
  await page.locator('.conn-live').waitFor({ timeout: 20000 });
  check('reconnects automatically', true);
  await row(page, 'Tomas Novak').filter({ hasText: 'Blocked' }).waitFor({ timeout: 8000 });
  check('events written while offline arrive after reconnecting', true);
  check('stale label cleared', await page.locator('.note.warn').count() === 0);
  check('no page reload through all of it', (await page.evaluate(() => window.__noReload)) === 'still here');

  await browser.close();
  await stop();
  fs.rmSync(root, { recursive: true, force: true });
  const failed = results.filter(([ok]) => !ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(async (err) => {
  console.error('FAIL', err.message);
  try { server && server.kill(); } catch {}
  process.exit(1);
});
