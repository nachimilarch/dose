import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, AT, NEAR, today } from './kit.js';

let k, call, t, id;
before(async () => {
  k = await boot('items-co'); ({ call, t, id } = k);
  id.doc = (await call('/api/doctors', t.admin, 'POST', { name: 'Dr Rao', category: 'A', assignTo: [id.rep] })).body.id;
  assert.equal((await call(`/api/doctors/${id.doc}/location`, t.rep, 'PUT', { ...AT, accuracy: 8 })).status, 200);
});
after(() => k.stop());

test('catalogue: admin adds samples, gifts and literature; reps only read', async () => {
  assert.equal((await call('/api/items', t.rep, 'POST', { kind: 'sample', name: 'X' })).status, 403);
  const s = await call('/api/items', t.admin, 'POST', { kind: 'sample', name: 'Cardio Plus 10s', productId: id.product });
  assert.equal(s.status, 201); id.sample = s.body.id;
  id.gift = (await call('/api/items', t.admin, 'POST', { kind: 'gift', name: 'Pen' })).body.id;
  id.lit = (await call('/api/items', t.admin, 'POST', { kind: 'literature', name: 'Cardio brochure' })).body.id;
  assert.equal((await call('/api/items', t.admin, 'POST', { kind: 'gift', name: 'Pen' })).status, 409);
  const list = await call('/api/items', t.rep);
  assert.deepEqual(list.body.map((i) => i.kind), ['sample', 'gift', 'literature']);
  assert.equal((await call('/api/items', t.other)).body.length, 0);
});

test('stock: a manager issues to their own rep only; the rep cannot issue to themselves', async () => {
  assert.equal((await call('/api/items/issue', t.rep, 'POST', { userId: id.rep, itemId: id.sample, qty: 5 })).status, 403);
  assert.equal((await call('/api/items/issue', t.mgr, 'POST', { userId: id.lone, itemId: id.sample, qty: 5 })).status, 403);
  assert.equal((await call('/api/items/issue', t.mgr, 'POST', { userId: id.rep, itemId: id.sample, qty: 10 })).status, 201);
  assert.equal((await call('/api/items/issue', t.mgr, 'POST', { userId: id.rep, itemId: id.gift, qty: 3 })).status, 201);
  const own = await call('/api/items/stock', t.rep);
  assert.deepEqual(own.body.map((r) => [r.item_name, r.qty]), [['Cardio Plus 10s', 10], ['Pen', 3]]);
  // another rep does not see it
  assert.equal((await call('/api/items/stock', t.rep2)).body.length, 0);
  assert.equal((await call(`/api/items/stock?userId=${id.rep}`, t.rep2)).status, 403);
});

test('requests: a rep asks, only their manager decides, approval credits the stock', async () => {
  const r = await call('/api/items/requests', t.rep, 'POST', { itemId: id.lit, qty: 20, note: 'new brochure' });
  assert.equal(r.status, 201);
  assert.equal((await call(`/api/items/requests/${r.body.id}/decision`, t.rep, 'PATCH', { status: 'Approved' })).status, 403);
  assert.equal((await call(`/api/items/requests/${r.body.id}/decision`, t.rep2, 'PATCH', { status: 'Approved' })).status, 403);
  assert.equal((await call(`/api/items/requests/${r.body.id}/decision`, t.mgr, 'PATCH', { status: 'Approved', qty: 15 })).status, 200);
  assert.equal((await call(`/api/items/requests/${r.body.id}/decision`, t.mgr, 'PATCH', { status: 'Approved' })).status, 409);
  const lit = (await call('/api/items/stock', t.rep)).body.find((x) => x.item_id === id.lit);
  assert.equal(lit.qty, 15);
  const rej = await call('/api/items/requests', t.rep, 'POST', { itemId: id.gift, qty: 50 });
  assert.equal((await call(`/api/items/requests/${rej.body.id}/decision`, t.mgr, 'PATCH', { status: 'Rejected' })).status, 200);
  assert.equal((await call('/api/items/stock', t.rep)).body.find((x) => x.item_id === id.gift).qty, 3);
  const mine = await call('/api/items/requests?status=Approved', t.rep);
  assert.equal(mine.body.length, 1);
});

test('visit: items given come out of stock, in the same transaction as the report', async () => {
  const kit = await call(`/api/doctors/${id.doc}/visit-kit`, t.rep);
  assert.deepEqual(kit.body.items.map((i) => [i.name, i.stock]), [['Cardio Plus 10s', 10], ['Pen', 3], ['Cardio brochure', 15]]);
  // more than held: refused, and nothing is reported or deducted
  const over = await call('/api/visits', t.rep, 'POST', { doctorId: id.doc, ...NEAR, items: [{ itemId: id.sample, qty: 4 }, { itemId: id.gift, qty: 9 }] });
  assert.equal(over.status, 409); assert.equal(over.body.code, 'INSUFFICIENT_STOCK');
  assert.equal((await call(`/api/visits?from=${today}`, t.rep)).body.length, 0);
  assert.equal((await call('/api/items/stock', t.rep)).body.find((x) => x.item_id === id.sample).qty, 10);
  // unknown item
  assert.equal((await call('/api/visits', t.rep, 'POST', { doctorId: id.doc, ...NEAR, items: [{ itemId: 99999, qty: 1 }] })).status, 400);
  const ok = await call('/api/visits', t.rep, 'POST', { doctorId: id.doc, ...NEAR, clientRef: 'items-ref-1', items: [{ itemId: id.sample, qty: 4 }, { itemId: id.lit, qty: 1 }, { itemId: id.sample, qty: 1 }] });
  assert.equal(ok.status, 201);
  const stock = (await call('/api/items/stock', t.rep)).body;
  assert.equal(stock.find((x) => x.item_id === id.sample).qty, 5);
  assert.equal(stock.find((x) => x.item_id === id.lit).qty, 14);
  // a retry of the same upload neither duplicates the report nor takes stock twice
  const again = await call('/api/visits', t.rep, 'POST', { doctorId: id.doc, ...NEAR, clientRef: 'items-ref-1', items: [{ itemId: id.sample, qty: 4 }] });
  assert.equal(again.body.duplicate, true);
  assert.equal((await call('/api/items/stock', t.rep)).body.find((x) => x.item_id === id.sample).qty, 5);
  const v = (await call(`/api/visits?from=${today}`, t.mgr)).body[0];
  assert.match(v.items_given, /Cardio Plus 10s ×5/);
});

test('ledger and the manager report show who gave what to whom', async () => {
  const led = await call('/api/items/ledger', t.rep);
  assert.deepEqual([...new Set(led.body.map((m) => m.kind))].sort(), ['issue', 'request', 'visit']);
  const rep = await call(`/api/items/report?from=${today}`, t.mgr);
  assert.equal(rep.status, 200);
  assert.deepEqual(rep.body.map((r) => [r.item_name, r.qty, r.doctor_name]).sort(), [['Cardio Plus 10s', 5, 'Dr Rao'], ['Cardio brochure', 1, 'Dr Rao']].sort());
  assert.equal((await call('/api/items/report', t.rep)).status, 403);
  const csv = await call(`/api/items/report?from=${today}&format=csv`, t.mgr);
  assert.match(csv.body, /Cardio Plus 10s/);
  // the manager can take back unused stock, but not more than the rep holds
  assert.equal((await call('/api/items/return', t.mgr, 'POST', { userId: id.rep, itemId: id.sample, qty: 6 })).status, 409);
  assert.equal((await call('/api/items/return', t.mgr, 'POST', { userId: id.rep, itemId: id.sample, qty: 5 })).status, 200);
});
