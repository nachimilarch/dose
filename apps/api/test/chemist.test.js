import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, AT, NEAR, FAR, today, daysAgo } from './kit.js';

let k, call, t, id;
const month = today.slice(0, 7);
before(async () => {
  k = await boot('chemist-co'); ({ call, t, id } = k);
  const ch = async (name, type, assignTo) => (await call('/api/chemists', t.admin, 'POST', { name, type, assignTo })).body.id;
  id.shop = await ch('Sri Medicals', 'retailer', [id.rep]);
  id.stk = await ch('Hyd Stockist', 'stockist', [id.rep]);
  id.mine2 = await ch('Other rep shop', 'retailer', [id.rep2]);
  assert.ok(id.shop && id.stk && id.mine2);
});
after(() => k.stop());

test('a rep sees only their chemists; first call pins the shop; only assigned people can pin', async () => {
  const list = await call('/api/chemists/mine', t.rep);
  assert.deepEqual(list.body.map((c) => [c.name, c.stockist, c.has_location]), [['Hyd Stockist', true, false], ['Sri Medicals', false, false]]);
  assert.equal((await call(`/api/chemists/${id.shop}/location`, t.lone, 'PUT', AT)).status, 403);
  assert.equal((await call(`/api/chemists/${id.shop}/location`, t.rep, 'PUT', { ...AT, accuracy: 900 })).status, 422);
  assert.equal((await call(`/api/chemists/${id.shop}/location`, t.rep, 'PUT', { ...AT, accuracy: 9 })).status, 200);
  assert.equal((await call(`/api/chemists/${id.shop}/location`, t.rep, 'PUT', { ...AT, accuracy: 9 })).status, 409);
  assert.equal((await call(`/api/chemists/${id.stk}/location`, t.rep, 'PUT', { ...AT, accuracy: 9 })).status, 200);
  assert.equal((await call(`/api/chemists/mine?userId=${id.rep}`, t.lone)).status, 403);
});

test('a chemist call needs the location check, and cannot be reported twice a day', async () => {
  const unpinned = await call('/api/chemist-visits', t.rep2, 'POST', { chemistId: id.mine2, ...NEAR });
  assert.equal(unpinned.status, 409); assert.equal(unpinned.body.code, 'LOCATION_NOT_SET');
  const far = await call('/api/chemist-visits', t.rep, 'POST', { chemistId: id.shop, ...FAR });
  assert.equal(far.status, 422); assert.equal(far.body.code, 'OUT_OF_RANGE');
  assert.equal((await call('/api/chemist-visits', t.rep2, 'POST', { chemistId: id.shop, ...NEAR })).status, 403);
  assert.equal((await call('/api/chemist-visits', t.rep, 'POST', { chemistId: id.shop, ...NEAR, visitDate: '2999-01-01' })).status, 400);
  const ok = await call('/api/chemist-visits', t.rep, 'POST', { chemistId: id.shop, ...NEAR, outcome: 'Stock check', clientRef: 'chem-ref-0001' });
  assert.equal(ok.status, 201);
  const dup = await call('/api/chemist-visits', t.rep, 'POST', { chemistId: id.shop, ...NEAR, clientRef: 'chem-ref-0001' });
  assert.equal(dup.body.duplicate, true);
  assert.equal((await call('/api/chemist-visits', t.rep, 'POST', { chemistId: id.shop, ...NEAR, clientRef: 'chem-ref-0002' })).body.code, 'ALREADY_REPORTED');
  const kit = await call(`/api/chemists/${id.shop}/call-kit`, t.rep);
  assert.ok(kit.body.reportedToday);
  assert.deepEqual(kit.body.stockists.map((s) => s.name), ['Hyd Stockist']);
  assert.equal(kit.body.products.find((p) => p.id === id.product).rate, 100); // retailers pay PTR
  assert.equal((await call(`/api/chemists/${id.stk}/call-kit`, t.rep)).body.products.find((p) => p.id === id.product).rate, 80); // stockists pay PTS
  const seen = await call(`/api/chemist-visits?from=${today}`, t.mgr);
  assert.equal(seen.body.length, 1); assert.equal(seen.body[0].chemist_name, 'Sri Medicals');
});

test('an order with the call feeds secondary sales and target achievement; free units are not sales', async () => {
  // a target for the rep (Growth feature, set by their manager)
  assert.equal((await call('/api/targets', t.mgr, 'PUT', { userId: id.rep, productId: id.product, month, targetQty: 100, targetValue: 10000 })).status, 200);
  const r = await call('/api/chemist-visits', t.rep2, 'POST', { chemistId: id.mine2, ...NEAR }); // unpinned: 409, so pin first
  assert.equal(r.status, 409);
  const stockistCall = await call('/api/chemist-visits', t.rep, 'POST', {
    chemistId: id.stk, ...NEAR, clientRef: 'chem-ref-0003',
    order: { lines: [{ productId: id.product, qty: 20, freeQty: 4, scheme: '5+1' }, { productId: id.product2, qty: 10 }, { productId: id.product, qty: 5 }] },
  });
  assert.equal(stockistCall.status, 201);
  assert.equal(stockistCall.body.orderTotal, 25 * 80 + 10 * 40); // PTS, merged lines, free units excluded
  const targets = (await call(`/api/targets?month=${month}`, t.rep)).body;
  const cp = targets.find((x) => x.product_id === id.product);
  assert.equal(cp.achieved_qty, 25); assert.equal(Number(cp.achieved_value), 2000);
  assert.equal(Number(targets.find((x) => x.product_id === id.product2).achieved_value), 400);
  const sales = (await call(`/api/secondary-sales?month=${month}`, t.rep)).body;
  assert.equal(sales.length, 2); assert.ok(sales.every((s) => s.order_id === stockistCall.body.orderId));
  // those lines cannot be deleted one by one
  assert.equal((await call(`/api/secondary-sales/${sales[0].id}`, t.rep, 'DELETE')).status, 409);
});

test('stand-alone orders: retries do not duplicate, stockist must be a stockist, cancelling takes the sales back out', async () => {
  const body = { chemistId: id.shop, stockistId: id.stk, clientRef: 'order-ref-0001', lines: [{ productId: id.product, qty: 10, freeQty: 1, scheme: '10+1' }] };
  const o = await call('/api/orders', t.rep, 'POST', body);
  assert.equal(o.status, 201); assert.equal(o.body.total, 1000);
  assert.equal((await call('/api/orders', t.rep, 'POST', body)).body.duplicate, true);
  assert.equal((await call('/api/orders', t.rep, 'POST', { ...body, clientRef: undefined, stockistId: id.mine2 })).status, 400);
  assert.equal((await call('/api/orders', t.rep, 'POST', { ...body, clientRef: undefined, lines: [{ productId: 99999, qty: 1 }] })).status, 400);
  assert.equal((await call('/api/orders', t.lone, 'POST', { ...body, clientRef: undefined })).status, 403);
  const achieved = async () => Number((await call(`/api/targets?month=${month}`, t.rep)).body.find((x) => x.product_id === id.product).achieved_value);
  assert.equal(await achieved(), 3000);
  // someone outside the team cannot cancel it; the rep's manager can
  assert.equal((await call(`/api/orders/${o.body.id}/cancel`, t.rep2, 'POST')).status, 403);
  assert.equal((await call(`/api/orders/${o.body.id}/cancel`, t.mgr, 'POST')).status, 200);
  assert.equal((await call(`/api/orders/${o.body.id}/cancel`, t.mgr, 'POST')).status, 409);
  assert.equal(await achieved(), 2000);
  const list = (await call(`/api/orders?from=${today}`, t.rep)).body;
  assert.equal(list.length, 2);
  const cancelled = list.find((x) => x.id === o.body.id);
  assert.equal(cancelled.status, 'Cancelled'); assert.equal(cancelled.stockist_name, 'Hyd Stockist');
  assert.deepEqual(cancelled.lines.map((l) => [l.product_name, l.qty, l.free_qty, l.scheme]), [['Cardio Plus', 10, 1, '10+1']]);
});

test('the order report is a Growth feature; plain order entry is Starter', async () => {
  await k.addons('chemist-co', []); // a Starter company
  assert.equal((await call('/api/orders', t.rep, 'POST', { chemistId: id.shop, lines: [{ productId: id.product2, qty: 2 }] })).status, 201);
  const gated = await call(`/api/orders/report?month=${month}`, t.mgr);
  assert.equal(gated.status, 403); assert.equal(gated.body.code, 'ADDON_REQUIRED');
  await k.addons('chemist-co', ['insights', 'payslips']);
  const rep = await call(`/api/orders/report?month=${month}`, t.mgr);
  assert.equal(rep.status, 200);
  assert.deepEqual(rep.body.byStockist.map((s) => [s.name, s.value]), [['Direct (no stockist)', 2500]]);
  assert.equal(rep.body.byRep[0].name, 'prep person');
  // a second company sees none of it
  assert.equal((await call('/api/orders', t.other)).body.length, 0);
});
