import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
// Dates relative to today so the expiry checks never go stale.
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

const { createApp } = await import('../src/app.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools } = await import('../src/db/tenants.js');

let server, base;
const call = async (path, { token, method = 'GET', json, raw } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const res = await fetch(base + path, { method, headers, body });
  if (raw) return res;
  return { status: res.status, body: await res.json().catch(() => null) };
};
const post = (path, token, json) => call(path, { token, method: 'POST', json });
const PW = 'password-12345';
const C = 'dist-one';
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const FY = (() => { const [y, m] = today.split('-').map(Number); const s = m >= 4 ? y : y - 1; return `${s}-${String((s + 1) % 100).padStart(2, '0')}`; })();
let admin, mgr, rep, other;
const id = {};

before(async () => {
  const conn = await provisionerConnection();
  await dropLeftovers(conn);
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.query('CREATE DATABASE cipher_platform_test CHARACTER SET utf8mb4');
  await conn.query('USE cipher_platform_test');
  await applyMigrations(conn, 'platform');
  await conn.end();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const su = (code, user) => post('/api/signup', null, { companyName: code, companyCode: code, adminName: user, adminUsername: user, adminEmail: `${user}@example.com`, password: PW });
  assert.equal((await su(C, 'dadmin')).status, 201);
  assert.equal((await su('dist-two', 'oadmin')).status, 201);
  const login = async (c, u) => (await post('/api/auth/login', null, { company: c, username: u, password: PW })).body.token;
  admin = await login(C, 'dadmin'); other = await login('dist-two', 'oadmin');
  const mk = async (username, role, managerIds = []) => (await post('/api/users', admin, { username, password: PW, fullName: `${username} person`, role, managerIds })).body.id;
  id.mgr = await mk('dmgr', 'L2'); id.rep = await mk('drep', 'L1', [id.mgr]);
  mgr = await login(C, 'dmgr'); rep = await login(C, 'drep');
  // Billing is a per-user add-on. The free trial includes it; without it the API refuses with ADDON_REQUIRED.
  assert.deepEqual((await call('/api/auth/me', { token: admin })).body.addons, ['billing', 'insights', 'payslips'], 'the trial includes Billing');
  await platform.query("DELETE oa FROM org_addons oa JOIN organizations o ON o.id = oa.org_id WHERE o.slug = ? AND oa.addon_code = 'billing'", [C]);
  (await import('../src/billing/pricing.js')).clearAddonCache();
  const gated = await call('/api/invoices', { token: admin });
  assert.equal(gated.status, 403); assert.equal(gated.body.code, 'ADDON_REQUIRED');
  await platform.query("INSERT IGNORE INTO org_addons (org_id, addon_code) SELECT id, 'billing' FROM organizations WHERE slug IN (?, 'dist-two')", [C]);
  (await import('../src/billing/pricing.js')).clearAddonCache();
  assert.deepEqual((await call('/api/auth/me', { token: admin })).body.addons, ['billing', 'insights', 'payslips']);
  assert.equal((await call('/api/settings', { token: admin, method: 'PUT', json: { company_name: 'Distro <Co>', gst_number: '29ABCDE1234F1Z5', address: 'Bengaluru' } })).status, 200);
  const prod = async (code, name, gst, pts, ptr, mrp) => (await post('/api/products', admin, { name, code, gst_percent: gst, pts, ptr, mrp })).body.id;
  id.pA = await prod('A1', 'Alpha Tabs', 12, 100, 110, 112);
  id.pB = await prod('B1', 'Beta Syrup', 5, 50, 55, 60);
  id.vendor = (await post('/api/parties', admin, { type: 'vendor', name: 'Maker Pharma', gstin: '29AAAAA0000A1Z5' })).body.id;
  id.ka = (await post('/api/parties', admin, { type: 'customer', name: 'Sri <b>Medicals</b>', gstin: '29BBBBB1111B1Z5', creditDays: 15 })).body.id;
  id.ts = (await post('/api/parties', admin, { type: 'customer', name: 'Hyd Pharma', gstin: '36CCCCC2222C1Z5' })).body.id;
});
after(async () => {
  const [orgs] = await platform.query('SELECT id FROM organizations');
  for (const o of orgs) await destroyOrganization(o.id);
  const conn = await provisionerConnection();
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.end();
  await closeAllTenantPools(); await platform.end(); server.close();
});

const stockOf = async (batch) => (await call('/api/stock', { token: admin })).body.find((s) => s.batch === batch)?.qty;

test('parties: validated GSTIN, no duplicates, admin only to change, anyone signed in can read', async () => {
  assert.equal((await post('/api/parties', admin, { type: 'customer', name: 'Bad GST', gstin: '123' })).status, 400);
  assert.equal((await post('/api/parties', admin, { type: 'customer', name: 'Hyd Pharma' })).status, 409);
  assert.equal((await post('/api/parties', rep, { type: 'customer', name: 'Rep made' })).status, 403);
  assert.equal((await call('/api/parties?type=customer', { token: rep })).body.length, 2);
  assert.equal((await call('/api/parties', { token: other })).body.length, 0);
});

test('purchases add batch stock; duplicate bills are refused; same batch tops up', async () => {
  const buy = (billNo, qty) => post('/api/purchases', admin, { vendorId: id.vendor, billNo, lines: [{ productId: id.pA, batch: 'A-001', expiry: inDays(700), qty, cost: 70 }, { productId: id.pB, batch: 'B-001', expiry: inDays(200), qty: 100, cost: 30 }] });
  const r = await buy('PB-1', 200);
  assert.equal(r.status, 201);
  assert.equal(r.body.total, 17000);
  assert.equal((await buy('PB-1', 5)).status, 409);
  assert.equal((await post('/api/purchases', rep, { vendorId: id.vendor, billNo: 'x', lines: [] })).status, 403);
  assert.equal((await buy('PB-2', 50)).status, 201);
  assert.equal(await stockOf('A-001'), 250);
  assert.equal(await stockOf('B-001'), 200);
  assert.equal((await post('/api/purchases', admin, { vendorId: id.ka, billNo: 'z', lines: [{ productId: id.pA, batch: 'q', qty: 1, cost: 1 }] })).status, 404, 'a customer is not a vendor');
});

test('invoice: GST maths, round-off, sequential FY numbers, stock moves, free qty counts as stock', async () => {
  const bA = (await call('/api/stock', { token: admin })).body.find((s) => s.batch === 'A-001').batch_id;
  const bB = (await call('/api/stock', { token: admin })).body.find((s) => s.batch === 'B-001').batch_id;
  id.bA = bA; id.bB = bB;
  const r = await post('/api/invoices', admin, { partyId: id.ka, lines: [{ batchId: bA, qty: 10, free: 2 }, { batchId: bB, qty: 3 }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.invoiceNo, `${FY}/1`);
  assert.deepEqual([r.body.taxable, r.body.gst, r.body.roundOff, r.body.grand], [1150, 127.5, 0.5, 1278]);
  assert.equal(await stockOf('A-001'), 238);
  assert.equal(await stockOf('B-001'), 197);
  id.inv1 = r.body.id;
  const r2 = await post('/api/invoices', admin, { partyId: id.ka, lines: [{ batchId: bA, qty: 1 }] });
  assert.equal(r2.body.invoiceNo, `${FY}/2`);
  assert.equal((await post('/api/invoices', rep, { partyId: id.ka, lines: [{ batchId: bA, qty: 1 }] })).status, 403);
  assert.equal((await post('/api/invoices', admin, { partyId: id.vendor, lines: [{ batchId: bA, qty: 1 }] })).status, 404, 'vendors cannot be billed');
  assert.equal((await post('/api/invoices', admin, { partyId: id.ka, lines: [{ batchId: bA, qty: 0 }] })).status, 400);
});

test('invoice: not enough stock is refused (nothing changes) unless explicitly allowed; MRP bills back out tax; discount applies', async () => {
  const before_ = await stockOf('B-001');
  const r = await post('/api/invoices', admin, { partyId: id.ka, lines: [{ batchId: id.bA, qty: 1 }, { batchId: id.bB, qty: 9999 }] });
  assert.equal(r.status, 409);
  assert.equal(r.body.shortfall.have, before_);
  assert.equal(await stockOf('A-001'), 237, 'the first line was rolled back with the rest');
  const neg = await post('/api/invoices', admin, { partyId: id.ka, allowNegativeStock: true, lines: [{ batchId: id.bB, qty: before_ + 3 }] });
  assert.equal(neg.status, 201);
  assert.equal(neg.body.negativeStock[0].after, -3);
  await post('/api/stock/' + id.bB, admin, {});
  assert.equal((await call(`/api/stock/${id.bB}`, { token: admin, method: 'PATCH', json: { qty: 100 } })).status, 200);
  const mrp = await post('/api/invoices', admin, { partyId: id.ka, billType: 'MRP', lines: [{ batchId: id.bA, qty: 1 }] });
  assert.deepEqual([mrp.body.taxable, mrp.body.gst, mrp.body.grand], [100, 12, 112]);
  const disc = await post('/api/invoices', admin, { partyId: id.ka, discountPct: 10, lines: [{ batchId: id.bA, qty: 10 }] });
  assert.deepEqual([disc.body.taxable, disc.body.gst, disc.body.grand], [900, 108, 1008]);
  id.inv2 = disc.body.id;
});

test('GST split follows the customer\'s state, and the printable invoice is escaped', async () => {
  const inter = await post('/api/invoices', admin, { partyId: id.ts, lines: [{ batchId: id.bA, qty: 1 }] });
  const html = await (await call(`/api/invoices/${inter.body.id}/html`, { token: admin, raw: true })).text();
  assert.match(html, /Inter-state supply \(IGST\)/);
  const intra = await (await call(`/api/invoices/${id.inv1}/html`, { token: admin, raw: true })).text();
  assert.match(intra, /Intra-state supply \(CGST \+ SGST\)/);
  assert.ok(intra.includes('Sri &lt;b&gt;Medicals&lt;/b&gt;') && !intra.includes('<b>Medicals'), 'party name is escaped');
  assert.ok(intra.includes('Distro &lt;Co&gt;'));
  assert.match(intra, /One Thousand Two Hundred Seventy Eight Only/);
  assert.equal((await call(`/api/invoices/${id.inv1}/html`, { token: rep, raw: true })).status, 403);
  assert.equal((await call(`/api/invoices/${id.inv1}`, { token: other })).status, 404, 'another company has no such invoice');
});

test('invoice numbers stay unique under concurrent billing', async () => {
  const results = await Promise.all(Array.from({ length: 5 }, () => post('/api/invoices', admin, { partyId: id.ka, lines: [{ batchId: id.bA, qty: 1 }] })));
  assert.ok(results.every((r) => r.status === 201), JSON.stringify(results.map((r) => r.status)));
  const nos = results.map((r) => r.body.invoiceNo);
  assert.equal(new Set(nos).size, 5);
});

test('collections: field staff record pending money, admin approves, nobody can over-collect, cancelled invoices are protected', async () => {
  const open = (await call(`/api/collections/open-invoices?partyId=${id.ka}`, { token: rep })).body;
  const inv = open.find((o) => o.id === id.inv2);
  assert.equal(inv.balance, 1008);
  const rec = await post('/api/collections', rep, { invoiceId: id.inv2, amount: 500, mode: 'Cash' });
  assert.equal(rec.body.status, 'Pending');
  assert.equal((await post('/api/collections', rep, { invoiceId: id.inv2, amount: 600 })).status, 409, 'only 508 is left once pending money counts');
  assert.equal((await post(`/api/collections/${rec.body.id}/decision`, rep, { status: 'Approved' })).status, 403);
  assert.equal((await post(`/api/collections/${rec.body.id}/decision`, admin, { status: 'Approved' })).status, 200);
  assert.equal((await post(`/api/collections/${rec.body.id}/decision`, admin, { status: 'Rejected' })).status, 409);
  const direct = await post('/api/collections', admin, { invoiceId: id.inv2, amount: 508, mode: 'UPI', reference: 'UTR1' });
  assert.equal(direct.body.status, 'Approved');
  assert.equal((await call('/api/invoices?q=' + encodeURIComponent(`${FY}/`), { token: mgr })).body.find((i) => i.id === id.inv2).balance, 0);
  assert.equal((await post(`/api/invoices/${id.inv2}/cancel`, admin, {})).status, 409, 'paid invoices cannot be cancelled');
  const mine = (await call('/api/collections', { token: rep })).body;
  assert.equal(mine.length, 1, 'reps see only what they recorded');
  // a rejected payment frees the invoice again
  const rec2 = await post('/api/collections', rep, { invoiceId: id.inv1, amount: 100 });
  await post(`/api/collections/${rec2.body.id}/decision`, admin, { status: 'Rejected' });
  const before_ = await stockOf('A-001');
  assert.equal((await post(`/api/invoices/${id.inv1}/cancel`, admin, {})).status, 200, 'with the payment rejected the invoice can be cancelled');
  assert.equal(await stockOf('A-001'), before_ + 12, 'cancelling puts the 10 + 2 free back');
  assert.equal((await post(`/api/invoices/${id.inv1}/cancel`, admin, {})).status, 409);
  assert.equal((await post('/api/collections', admin, { invoiceId: id.inv1, amount: 1 })).status, 409, 'cancelled invoices take no payments');
});

test('credit and debit notes move stock, appear in the ledger and GST register', async () => {
  const cn = await post('/api/notes/credit', admin, { partyId: id.ka, remarks: 'Expired return', lines: [{ batchId: id.bA, qty: 5, rate: 100 }] });
  assert.equal(cn.status, 201, JSON.stringify(cn.body));
  assert.equal(cn.body.noteNo, `CN/${FY}/1`);
  assert.equal(cn.body.total, 560);
  assert.equal((await post('/api/notes/credit', admin, { partyId: id.vendor, lines: [{ batchId: id.bA, qty: 1, rate: 1 }] })).status, 404);
  const before_ = await stockOf('A-001');
  const dn = await post('/api/notes/debit', admin, { partyId: id.vendor, lines: [{ batchId: id.bA, qty: 4 }] });
  assert.equal(dn.status, 201);
  assert.equal(dn.body.total, 313.6, '4 x cost 70 plus 12% GST');
  assert.equal(await stockOf('A-001'), before_ - 4);
  assert.equal((await post('/api/notes/debit', admin, { partyId: id.vendor, lines: [{ batchId: id.bA, qty: 99999 }] })).status, 409);
  const ledger = (await call(`/api/parties/${id.ka}/ledger`, { token: mgr })).body;
  assert.ok(ledger.entries.some((e) => e.kind === 'Credit note' && e.credit === 560));
  const gst = (await call(`/api/dist-reports/gst?from=${today.slice(0, 7)}-01`, { token: admin })).body;
  const row = gst.find((r) => r.doc_type === 'Credit note');
  assert.deepEqual([row.taxable, row.cgst, row.sgst, row.total], [-500, -30, -30, -560]);
  assert.ok(gst.some((r) => r.doc_type === 'Invoice' && r.igst > 0), 'the Telangana invoice is IGST');
  const html = await (await call(`/api/notes/credit/${cn.body.id}/html`, { token: admin, raw: true })).text();
  assert.match(html, /CREDIT NOTE/);
});

test('outstanding and ageing use each customer\'s credit days', async () => {
  await platform.query('SELECT 1');
  const o = (await call('/api/outstanding', { token: rep })).body;
  const ka = o.customers.find((c) => c.name.includes('Medicals'));
  assert.ok(ka.outstanding > 0 && ka.current === ka.outstanding, 'recent invoices are within 15 credit days');
  assert.equal(ka.creditNotes, 560);
  assert.equal(o.totals.outstanding, o.customers.reduce((s, c) => s + c.outstanding, 0));
  assert.equal((await call('/api/outstanding', { token: other })).body.customers.length, 0);
});

test('reports: managers read, reps cannot; CSV download; expiry and stock statements', async () => {
  assert.equal((await call('/api/dist-reports/stock', { token: rep })).status, 403);
  const exp = (await call('/api/dist-reports/expiry?days=365', { token: mgr })).body;
  assert.ok(exp.some((e) => e.batch === 'B-001'), 'Beta expires in 200 days');
  assert.equal((await call('/api/dist-reports/expiry?days=30', { token: mgr })).body.length, 0);
  const st = (await call('/api/dist-reports/stock', { token: admin })).body;
  assert.ok(st.find((s) => s.batch === 'A-001').value > 0);
  const csv = await (await call('/api/dist-reports/gst?format=csv', { token: admin, raw: true })).text();
  assert.match(csv, /Date,Document,Type,Party,GSTIN/);
  const byProd = (await call(`/api/dist-reports/product`, { token: admin })).body;
  assert.ok(byProd[0].value > 0);
  assert.ok((await call('/api/dist-reports/monthly', { token: admin })).body.length >= 1);
});

test('secondary sales roll into the monthly target achievement', async () => {
  const month = today.slice(0, 7);
  assert.equal((await post('/api/secondary-sales', rep, { productId: id.pA, qty: 40, value: 4000 })).status, 201);
  const second = await post('/api/secondary-sales', rep, { productId: id.pA, qty: 10, value: 1000 });
  assert.equal((await post('/api/secondary-sales', mgr, { productId: id.pA, qty: 5, value: 500, userId: id.rep })).status, 201);
  assert.equal((await post('/api/secondary-sales', rep, { productId: id.pA, qty: 5, userId: id.mgr })).status, 403);
  let t = (await call(`/api/targets?month=${month}`, { token: rep })).body.find((x) => x.product_id === id.pA);
  assert.deepEqual([t.achieved_qty, Number(t.achieved_value)], [55, 5500]);
  await call('/api/targets', { token: mgr, method: 'PUT', json: { userId: id.rep, productId: id.pA, month, targetQty: 100, targetValue: 10000 } });
  assert.equal((await call(`/api/secondary-sales/${second.body.id}`, { token: rep, method: 'DELETE' })).status, 200);
  t = (await call(`/api/targets?month=${month}`, { token: rep })).body.find((x) => x.product_id === id.pA);
  assert.deepEqual([t.target_qty, t.achieved_qty], [100, 45], 'target kept, achievement recomputed');
  assert.equal((await call('/api/secondary-sales', { token: mgr })).body.length, 2);
});

test('more bills and notes at once than the company has database connections: all are saved, none waits forever', { timeout: 20_000 }, async () => {
  const lines = [{ batchId: id.bA, qty: 1 }];
  const all = await Promise.all(Array.from({ length: 12 }, () => [post('/api/invoices', admin, { partyId: id.ka, allowNegativeStock: true, lines }), post('/api/notes/credit', admin, { partyId: id.ka, lines })]).flat());
  assert.deepEqual([...new Set(all.map((r) => r.status))], [201]);
  assert.equal(new Set(all.map((r) => r.body.invoiceNo ?? r.body.noteNo)).size, 24);
});
