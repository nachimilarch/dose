import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, AT, NEAR, FAR, today, daysAgo } from './kit.js';

// What the phone's offline queue relies on from the server: late uploads land on the day the call happened, retries never duplicate,
// and the server repeats the location check on the coordinates captured at the time.
let k, call, t, id;
before(async () => {
  k = await boot('offline-co'); ({ call, t, id } = k);
  id.doc = (await call('/api/doctors', t.admin, 'POST', { name: 'Dr Late', assignTo: [id.rep] })).body.id;
  await call(`/api/doctors/${id.doc}/location`, t.rep, 'PUT', { ...AT, accuracy: 8 });
});
after(() => k.stop());

test('a queued report keeps its original day and time and is uploaded once however often it is retried', async () => {
  const when = daysAgo(2);
  const body = { doctorId: id.doc, ...NEAR, visitDate: when, visitTime: '11:15:00', clientRef: 'queued-ref-0001' };
  const first = await call('/api/visits', t.rep, 'POST', body);
  assert.equal(first.status, 201);
  for (let i = 0; i < 3; i++) {
    const again = await call('/api/visits', t.rep, 'POST', body);
    assert.equal(again.status, 200); assert.equal(again.body.duplicate, true); assert.equal(again.body.id, first.body.id);
  }
  const list = (await call(`/api/visits?from=${when}&to=${when}`, t.rep)).body;
  assert.equal(list.length, 1);
  assert.equal(list[0].visit_time, '11:15:00');
  assert.equal((await call(`/api/visits?from=${today}`, t.rep)).body.length, 0);
});

test('a different reference for the same doctor and day is refused with a code the phone can discard on', async () => {
  const r = await call('/api/visits', t.rep, 'POST', { doctorId: id.doc, ...NEAR, visitDate: daysAgo(2), clientRef: 'queued-ref-0002' });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'ALREADY_REPORTED');
});

test('the location check is repeated on upload, and a future date is refused', async () => {
  const far = await call('/api/visits', t.rep, 'POST', { doctorId: id.doc, ...FAR, visitDate: daysAgo(1), clientRef: 'queued-ref-0003' });
  assert.equal(far.status, 422); assert.equal(far.body.code, 'OUT_OF_RANGE');
  const tomorrow = new Date(Date.now() + 86400000 * 2).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  assert.equal((await call('/api/visits', t.rep, 'POST', { doctorId: id.doc, ...NEAR, visitDate: tomorrow, clientRef: 'queued-ref-0004' })).status, 400);
  // someone else's token cannot upload a report for a doctor that is not theirs
  assert.equal((await call('/api/visits', t.lone, 'POST', { doctorId: id.doc, ...NEAR, clientRef: 'queued-ref-0005' })).status, 403);
});
