// Unit tests for the presence engine: status changes, quiet periods, schedules, usage windows,
// session end, alerts. Run: node --test office/server/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { computePresence, scheduleStatus, usageState, meetingTimeline } from '../presence.mjs';

const T0 = Date.parse('2026-12-01T15:00:00Z'); // 09:00 in America/Chicago
const at = (min) => new Date(T0 + min * 60000).toISOString();
const roster = [
  { id: 'delivery-lead', name: 'Delivery lead' },
  { id: 'asha-rao', name: 'Asha Rao', title: 'Java Developer II' },
  { id: 'qa-engineer', name: 'Priya Nair', title: 'QA Engineer' },
  { id: 'market-researcher', name: 'Leo Park', title: 'Market Researcher' }
];
const P = (events, nowMin, extra = {}) => computePresence({ events, tools: extra.tools || [], roster, schedule: extra.schedule || null, usage: extra.usage || null, now: T0 + nowMin * 60000 });

test('lead announcement + run start = Working with task; tool events confirm it', () => {
  const events = [
    { ts: at(0), actor: 'delivery-lead', type: 'status', data: { agent: 'asha-rao', base: 'developer', state: 'working', now: 'Build S-013 T1', story: 'S-013' } },
    { ts: at(0.2), actor: 'developer', type: 'run', data: { phase: 'start', agent_id: 'ag1' } }
  ];
  const tools = [{ ts: at(12), actor: 'developer', agent_id: 'ag1', phase: 'start', tool: 'WebSearch', kind: 'search', target: 'spring boot csv streaming' }];
  // tool events carry the base agent name (hooks only know agent_type); the run's agent_id binds them to the persona
  const r = P(events, 13, { tools });
  const a = r.people['asha-rao'];
  assert.equal(a.status, 'working');
  assert.equal(a.detail, 'Build S-013 T1');
  assert.equal(a.tasks[0].title, 'Build S-013 T1');
  assert.equal(a.confirmedAt, T0 + 12 * 60000);
  assert.equal(a.activity.kind, 'search');
  assert.equal(a.activity.running, true);
  assert.equal(r.people.developer, undefined, 'base agent is not shown as a separate person');
});

test('run end is an explicit signal: Idle, confirmed at stop time', () => {
  const events = [
    { ts: at(0), actor: 'qa-engineer', type: 'run', data: { phase: 'start', agent_id: 'q1' } },
    { ts: at(9), actor: 'qa-engineer', type: 'usage', data: { agent_id: 'q1', duration_s: 540 } }
  ];
  const q = P(events, 10).people['qa-engineer'];
  assert.equal(q.status, 'idle');
  assert.equal(q.confirmedAt, T0 + 9 * 60000);
});

test('quiet period: a hung run never becomes Idle — it becomes No current status with last known Working', () => {
  const events = [{ ts: at(0), actor: 'qa-engineer', type: 'run', data: { phase: 'start', agent_id: 'q1' } }];
  const q = P(events, 45).people['qa-engineer'];
  assert.equal(q.status, 'none');
  assert.equal(q.label, 'No current status');
  assert.equal(q.lastKnown.status, 'working');
  assert.equal(q.lastKnown.at, T0);
  assert.equal(q.confirmedAt, null);
});

test('quiet period: old Idle expires to No current status (never Off duty) and keeps last known', () => {
  const events = [
    { ts: at(0), actor: 'qa-engineer', type: 'run', data: { phase: 'start', agent_id: 'q1' } },
    { ts: at(5), actor: 'qa-engineer', type: 'usage', data: { agent_id: 'q1' } }
  ];
  assert.equal(P(events, 60).people['qa-engineer'].status, 'idle');
  const q = P(events, 200).people['qa-engineer'];
  assert.equal(q.status, 'none');
  assert.equal(q.lastKnown.status, 'idle');
  assert.equal(q.lastKnown.at, T0 + 5 * 60000);
});

test('unrelated activity by others never changes a quiet teammate', () => {
  const events = [{ ts: at(0), actor: 'delivery-lead', type: 'hire', data: { role: 'market-researcher' } }];
  for (let i = 1; i < 300; i += 7) events.push({ ts: at(i), actor: 'delivery-lead', type: 'commit', title: 'x' });
  const m = P(events, 300).people['market-researcher'];
  assert.equal(m.status, 'none');
  assert.notEqual(m.status, 'off_duty');
});

const schedule = {
  timezone: 'America/Chicago', workdays: [1, 2, 3, 4, 5], hours: { start: '09:00', end: '18:00' },
  breaks: [{ name: 'Lunch', start: '12:30', end: '13:15' }],
  people: { 'qa-engineer': { leave: [{ from: '2026-12-01', to: '2026-12-02', reason: 'Annual leave' }] } }
};

test('schedule: lunch = On break, after hours = Off duty, leave = Off duty; real work beats the schedule', () => {
  assert.equal(scheduleStatus(schedule, 'asha-rao', T0 + 225 * 60000).status, 'on_break'); // 12:45 CST
  assert.equal(scheduleStatus(schedule, 'asha-rao', T0 + 600 * 60000).status, 'off_duty'); // 19:00 CST
  assert.equal(scheduleStatus(schedule, 'qa-engineer', T0 + 60 * 60000).reason, 'Annual leave');
  assert.equal(scheduleStatus(schedule, 'asha-rao', T0 + 60 * 60000), null); // 10:00 on duty
  const lunch = P([], 225, { schedule }).people['asha-rao'];
  assert.equal(lunch.status, 'on_break');
  assert.equal(lunch.source, 'schedule');
  const working = P([
    { ts: at(220), actor: 'asha-rao', type: 'run', data: { phase: 'start', agent_id: 'a9' } }
  ], 225, { schedule }).people['asha-rao'];
  assert.equal(working.status, 'working');
});

test('explicit presence events: On break until a time, then fall back', () => {
  const events = [{ ts: at(0), actor: 'delivery-lead', type: 'presence', data: { agent: 'asha-rao', state: 'on_break', reason: 'Coffee', until: at(15) } }];
  const b = P(events, 10).people['asha-rao'];
  assert.equal(b.status, 'on_break');
  assert.equal(b.until, T0 + 15 * 60000);
  assert.equal(P(events, 16).people['asha-rao'].status, 'none');
});

test('Blocked stays visible within its window, then No current status', () => {
  const events = [{ ts: at(0), actor: 'delivery-lead', type: 'status', data: { agent: 'asha-rao', state: 'blocked', now: 'Waiting for DB credentials' } }];
  assert.equal(P(events, 100).people['asha-rao'].status, 'blocked');
  const late = P(events, 300).people['asha-rao'];
  assert.equal(late.status, 'none');
  assert.equal(late.lastKnown.status, 'blocked');
});

test('notification → Waiting on you + alert; your reply clears it', () => {
  const events = [
    { ts: at(0), actor: 'delivery-lead', type: 'turn', data: { state: 'end' } },
    { ts: at(1), actor: 'delivery-lead', type: 'notification', title: 'Claude needs your permission to use Bash', data: { kind: 'permission_prompt' } }
  ];
  const r = P(events, 2);
  assert.equal(r.people['delivery-lead'].status, 'waiting');
  assert.equal(r.alerts.length, 1);
  const r2 = P([...events, { ts: at(3), actor: 'user', type: 'user_message', title: 'yes' }], 4);
  assert.equal(r2.people['delivery-lead'].status, 'working');
  assert.equal(r2.alerts.length, 0);
});

test('open question → alert until answered', () => {
  const q = { ts: at(0), actor: 'delivery-lead', type: 'question', story: 'S-016', title: 'Deploy to staging?', data: { state: 'open', to: 'user' } };
  assert.equal(P([q], 1).alerts[0].text, 'Deploy to staging?');
  assert.equal(P([q, { ...q, ts: at(2), data: { state: 'answered' } }], 3).alerts.length, 0);
});

test('session end: lead Off duty; interrupted run becomes No current status with last known', () => {
  const events = [
    { ts: at(0), actor: 'delivery-lead', type: 'session', data: { state: 'start' } },
    { ts: at(1), actor: 'qa-engineer', type: 'run', data: { phase: 'start', agent_id: 'q1' } },
    { ts: at(5), actor: 'delivery-lead', type: 'session', data: { state: 'end', reason: 'prompt_input_exit' } }
  ];
  const r = P(events, 6);
  assert.equal(r.people['delivery-lead'].status, 'off_duty');
  assert.equal(r.people['qa-engineer'].status, 'none');
  assert.equal(r.people['qa-engineer'].lastKnown.status, 'working');
  assert.match(r.people['qa-engineer'].lastKnown.detail, /Session ended/);
});

test('usage windows: ≥95% 5h = break for teammates not working; 7d ≥95% = day off; resets afterwards', () => {
  const reset = Math.floor((T0 + 60 * 60000) / 1000);
  const usage = { updated_at: at(0), five_hour: { used_percentage: 96, resets_at: reset }, seven_day: { used_percentage: 40, resets_at: reset + 86400 } };
  const events = [
    { ts: at(0), actor: 'asha-rao', type: 'run', data: { phase: 'start', agent_id: 'a1' } },
    { ts: at(0), actor: 'qa-engineer', type: 'run', data: { phase: 'start', agent_id: 'q1' } },
    { ts: at(2), actor: 'qa-engineer', type: 'usage', data: { agent_id: 'q1' } }
  ];
  const r = P(events, 5, { usage });
  assert.equal(r.usage.mode, 'break');
  assert.equal(r.people['asha-rao'].status, 'working');
  assert.equal(r.people['qa-engineer'].status, 'on_break');
  assert.equal(r.people['qa-engineer'].source, 'usage');
  assert.equal(usageState({ ...usage, seven_day: { used_percentage: 97, resets_at: reset + 86400 } }, T0).mode, 'dayoff');
  assert.equal(usageState(usage, T0 + 61 * 60000).mode, 'normal');
  assert.equal(usageState(usage, T0 + 40 * 60000).stale, true);
});

test('multiple tasks and offboarding', () => {
  const events = [
    { ts: at(0), actor: 'delivery-lead', type: 'status', data: { agent: 'asha-rao', state: 'working', tasks: [{ id: 'S-013', title: 'CSV export' }, { id: 'BUG-0007', title: 'Fix quoting' }] } },
    { ts: at(1), actor: 'delivery-lead', type: 'offboard', data: { role: 'market-researcher', reason: 'Research done' } }
  ];
  const r = P(events, 2);
  assert.equal(r.people['asha-rao'].tasks.length, 2);
  assert.equal(r.people['market-researcher'].status, 'off_duty');
  assert.equal(r.people['market-researcher'].employment, 'offboarded');
});

test('meetings: participants show Working "In standup" until the meeting ends', () => {
  const events = [
    { ts: at(0), actor: 'delivery-lead', type: 'meeting', data: { kind: 'standup', participants: ['asha-rao', 'qa-engineer'] } },
    { ts: at(8), actor: 'delivery-lead', type: 'meeting', data: { kind: 'standup', state: 'end', participants: ['asha-rao', 'qa-engineer'] } }
  ];
  assert.equal(P(events.slice(0, 1), 3).people['asha-rao'].detail, 'In standup');
  assert.equal(P(events, 9).people['asha-rao'].status, 'idle');
});

test('lead status done → Idle and tasks cleared (regression)', () => {
  const events = [
    { ts: at(0), actor: 'delivery-lead', type: 'status', data: { agent: 'asha-rao', state: 'working', now: 'Build S-013', story: 'S-013' } },
    { ts: at(5), actor: 'delivery-lead', type: 'status', data: { agent: 'asha-rao', state: 'done', now: 'Build S-013', story: 'S-013' } }
  ];
  const a = P(events, 6).people['asha-rao'];
  assert.equal(a.status, 'idle');
  assert.equal(a.detail, 'Finished: Build S-013');
  assert.equal(a.tasks.length, 0);
});

test('run start keeps the lead’s description of the work', () => {
  const events = [
    { ts: at(0), actor: 'delivery-lead', type: 'status', data: { agent: 'asha-rao', state: 'working', now: 'Export and county fix', tasks: [{ id: 'S-013', title: 'CSV export' }, { id: 'BUG-0007', title: 'County fix' }] } },
    { ts: at(0.1), actor: 'asha-rao', type: 'run', data: { phase: 'start', agent_id: 'x1' } }
  ];
  const a = P(events, 1).people['asha-rao'];
  assert.equal(a.detail, 'Export and county fix');
  assert.equal(a.tasks.length, 2);
});

test('meeting end without participants releases everyone in it; people return to Idle', () => {
  const events = [
    { ts: at(0), actor: 'delivery-lead', type: 'meeting', title: 'Sprint 1 planning', data: { kind: 'planning', id: 'plan-1', participants: ['asha-rao', 'qa-engineer'] } },
    { ts: at(10), actor: 'delivery-lead', type: 'meeting', data: { kind: 'planning', state: 'end' } }
  ];
  assert.equal(P(events.slice(0, 1), 5).people['asha-rao'].detail, 'In sprint 1 planning');
  const r = P(events, 11);
  assert.equal(r.people['asha-rao'].status, 'idle');
  assert.equal(r.people['qa-engineer'].status, 'idle');
  const m = meetingTimeline(events, T0 + 11 * 60000)[0];
  assert.equal(m.endReason, 'ended');
});

test('a meeting nobody closes is not shown as running forever', () => {
  const events = [{ ts: at(0), actor: 'delivery-lead', type: 'meeting', title: 'Refinement', data: { kind: 'refinement', participants: ['asha-rao'] } }];
  const a = P(events, 45).people['asha-rao'];
  assert.equal(a.status, 'none');
  assert.equal(a.lastKnown.detail, 'In refinement');
  const m = meetingTimeline(events, T0 + 45 * 60000)[0];
  assert.equal(m.endReason, 'no activity');
  assert.equal(m.end, T0 + 30 * 60000);
});

test('transcript lines keep a meeting alive and add the speaker', () => {
  const events = [
    { ts: at(0), actor: 'delivery-lead', type: 'meeting', title: 'Planning', data: { kind: 'planning', id: 'p1', participants: ['asha-rao'] } },
    { ts: at(25), actor: 'qa-engineer', type: 'transcript', data: { meeting: 'p1', speaker: 'qa-engineer', text: 'I will write the scenarios.' } }
  ];
  const r = P(events, 40);
  assert.equal(r.people['asha-rao'].status, 'working');
  assert.equal(r.people['qa-engineer'].status, 'working');
  const m = meetingTimeline(events, T0 + 40 * 60000)[0];
  assert.equal(m.end, null);
  assert.deepEqual(m.participants, ['asha-rao', 'qa-engineer']);
});

test('one meeting at a time: joining a new meeting leaves the old one; an emptied meeting closes', () => {
  const events = [
    { ts: at(0), actor: 'delivery-lead', type: 'meeting', data: { kind: 'kickoff', id: 'k', participants: ['asha-rao'] } },
    { ts: at(5), actor: 'delivery-lead', type: 'meeting', data: { kind: 'standup', id: 's', participants: ['asha-rao', 'qa-engineer'] } }
  ];
  const [k, s2] = meetingTimeline(events, T0 + 6 * 60000);
  assert.equal(k.endReason, 'everyone left');
  assert.deepEqual(s2.participants, ['asha-rao', 'qa-engineer']);
  assert.equal(P(events, 6).people['asha-rao'].detail, 'In standup');
});

test('session end closes open meetings', () => {
  const events = [
    { ts: at(0), actor: 'delivery-lead', type: 'meeting', data: { kind: 'planning', participants: ['asha-rao'] } },
    { ts: at(3), actor: 'delivery-lead', type: 'session', data: { state: 'end' } }
  ];
  assert.equal(meetingTimeline(events, T0 + 4 * 60000)[0].endReason, 'session ended');
  assert.equal(P(events, 4).people['asha-rao'].status, 'none');
});

test('team-wide presence: holiday for everyone until it ends; real work still shows', () => {
  const events = [
    { ts: at(0), actor: 'asha-rao', type: 'run', data: { phase: 'start', agent_id: 'r1' } },
    { ts: at(1), actor: 'delivery-lead', type: 'presence', title: 'Company holiday', data: { agent: '*', state: 'off_duty', reason: 'Company holiday', until: at(120) } }
  ];
  const r = P(events, 5);
  assert.equal(r.people['qa-engineer'].status, 'off_duty');
  assert.equal(r.people['qa-engineer'].detail, 'Company holiday');
  assert.equal(r.people['asha-rao'].status, 'working');
  assert.equal(P(events, 125).people['qa-engineer'].status, 'none');
});

test('usage limit reached (rate limit) puts everyone on a break until work resumes', () => {
  const events = [
    { ts: at(0), actor: 'asha-rao', type: 'run', data: { phase: 'start', agent_id: 'r1' } },
    { ts: at(2), actor: 'delivery-lead', type: 'limit', title: 'Usage limit reached', data: { state: 'reached', kind: 'rate_limit' } }
  ];
  const r = P(events, 3);
  assert.equal(r.people['asha-rao'].status, 'on_break');
  assert.equal(r.people['qa-engineer'].status, 'on_break');
  assert.equal(r.usage.mode, 'break');
  const resumed = [...events, { ts: at(30), actor: 'delivery-lead', type: 'notification', data: { kind: 'quota_auto_resume_fired' } }];
  assert.notEqual(P(resumed, 31).usage.mode, 'break');
});

test('5-hour window at 100% puts everyone on a break, even mid-run', () => {
  const reset = Math.floor((T0 + 60 * 60000) / 1000);
  const usage = { updated_at: at(0), five_hour: { used_percentage: 100, resets_at: reset } };
  const events = [{ ts: at(0), actor: 'asha-rao', type: 'run', data: { phase: 'start', agent_id: 'r1' } }];
  const r = P(events, 2, { usage });
  assert.equal(r.people['asha-rao'].status, 'on_break');
  assert.match(r.people['asha-rao'].detail, /everyone/);
});
