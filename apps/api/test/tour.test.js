import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, today } from './kit.js';

const month = today.slice(0, 7);
const from = (start, n) => new Date(start + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
// The days used here must share one month, so in a month's last days they start with the next month instead.
const soon = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => Date.now() + n * 86400000).find((s) => from(s, 1).slice(0, 7) === from(s, 6).slice(0, 7));
const day = (n) => from(soon, n);
let k, call, t, id;
before(async () => { k = await boot('tour-co'); ({ call, t, id } = k); });
after(() => k.stop());
const put = (tok, date, workType = 'Field Work', area = 'Kukatpally') => call('/api/tours', tok, 'PUT', { date, workType, area });

test('a rep fills the month and submits it; an empty plan cannot be submitted', async () => {
  assert.equal((await call('/api/tour-months/submit', t.rep, 'POST', { month })).status, 400);
  assert.equal((await put(t.rep, day(1))).status, 200);
  assert.equal((await put(t.rep, day(2), 'Meeting', 'HQ')).status, 200);
  assert.equal((await call('/api/tour-months/submit', t.rep, 'POST', { month: '2020-01' })).status, 400);
  const s = await call('/api/tour-months/submit', t.rep, 'POST', { month: day(1).slice(0, 7) });
  assert.equal(s.status, 200); assert.equal(s.body.days >= 1, true);
});

test('a submitted plan is locked for the rep until the manager decides', async () => {
  const m = day(1).slice(0, 7);
  const locked = await put(t.rep, day(1), 'Office');
  assert.equal(locked.status, 409); assert.equal(locked.body.code, 'TOUR_LOCKED');
  assert.equal((await call(`/api/tours/${day(1)}`, t.rep, 'DELETE')).status, 409);
  assert.equal((await call('/api/tour-months/submit', t.rep, 'POST', { month: m })).status, 409);
  const row = (await call(`/api/tour-months?month=${m}`, t.mgr)).body.find((r) => r.user_id === id.rep);
  assert.equal(row.status, 'Submitted'); assert.ok(row.days >= 1);
  // nobody else can decide; a rep cannot approve; sending back needs a reason
  const dec = (tok, status, remarks) => call('/api/tour-months/decision', tok, 'POST', { userId: id.rep, month: m, status, remarks });
  assert.equal((await dec(t.rep, 'Approved')).status, 403);
  assert.equal((await dec(t.rep2, 'Approved')).status, 403);
  assert.equal((await dec(t.lone, 'Approved')).status, 403);
  assert.equal((await dec(t.mgr, 'Rejected')).status, 400);
  assert.equal((await dec(t.mgr, 'Rejected', 'Add Saturday visits')).status, 200);
  assert.equal((await dec(t.mgr, 'Approved')).status, 409);
});

test('a sent-back plan can be edited (which reopens it) and resubmitted; approval locks it', async () => {
  const m = day(1).slice(0, 7);
  assert.equal((await put(t.rep, day(3), 'Field Work', 'Miyapur')).status, 200);
  assert.equal((await call('/api/tour-months/submit', t.rep, 'POST', { month: m })).status, 200);
  assert.equal((await call('/api/tour-months/decision', t.mgr, 'POST', { userId: id.rep, month: m, status: 'Approved' })).status, 200);
  const days = (await call(`/api/tours?month=${m}`, t.rep)).body;
  assert.ok(days.length >= 3 && days.every((d) => d.status === 'Approved'));
  assert.equal((await put(t.rep, day(4))).body.code, 'TOUR_LOCKED');
  // the rep asks for a change, the manager unlocks, the rep edits and resubmits
  assert.equal((await call('/api/tour-months/request-change', t.rep, 'POST', { month: m, reason: 'x' })).status, 400);
  assert.equal((await call('/api/tour-months/request-change', t.rep, 'POST', { month: m, reason: 'Conference moved' })).status, 200);
  const flagged = (await call(`/api/tour-months?month=${m}`, t.mgr)).body.find((r) => r.user_id === id.rep);
  assert.equal(flagged.change_requested, true); assert.equal(flagged.change_reason, 'Conference moved');
  assert.equal((await call('/api/tour-months/unlock', t.rep, 'POST', { userId: id.rep, month: m })).status, 403);
  assert.equal((await call('/api/tour-months/unlock', t.mgr, 'POST', { userId: id.rep, month: m })).status, 200);
  assert.equal((await call('/api/tour-months/unlock', t.mgr, 'POST', { userId: id.rep, month: m })).status, 409);
  assert.equal((await put(t.rep, day(4), 'Training', 'Conference hall')).status, 200);
  assert.equal((await call(`/api/tours/${day(4)}`, t.rep, 'DELETE')).status, 200);
  assert.equal((await call('/api/tour-months/submit', t.rep, 'POST', { month: m })).status, 200);
});

test('a late submission is flagged against the company deadline, and a rep sees only their own team scope', async () => {
  assert.equal((await call('/api/settings', t.admin, 'PUT', { tour_deadline_day: '30' })).status, 400);
  assert.equal((await call('/api/settings', t.admin, 'PUT', { tour_deadline_day: '1' })).status, 200);
  assert.equal((await put(t.rep2, day(1))).status, 200);
  const s = await call('/api/tour-months/submit', t.rep2, 'POST', { month: day(1).slice(0, 7) });
  assert.equal(s.body.late, true); // the deadline day of the month before has always passed for the current month, unless today is the 1st
  const mine = (await call(`/api/tour-months?month=${day(1).slice(0, 7)}`, t.rep)).body;
  assert.deepEqual(mine.map((r) => r.user_id), [id.rep]);
  const team = (await call(`/api/tour-months?month=${day(1).slice(0, 7)}`, t.mgr)).body.map((r) => r.user_id).sort();
  assert.deepEqual(team, [id.mgr, id.rep, id.rep2].sort()); // the manager sees their own row too
  // a person with no manager is decided on by an admin
  assert.equal((await put(t.lone, day(1))).status, 200);
  assert.equal((await call('/api/tour-months/submit', t.lone, 'POST', { month: day(1).slice(0, 7) })).status, 200);
  assert.equal((await call('/api/tour-months/decision', t.admin, 'POST', { userId: id.lone, month: day(1).slice(0, 7), status: 'Approved' })).status, 200);
});
