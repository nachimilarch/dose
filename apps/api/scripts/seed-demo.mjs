import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Fills a running API with a demo company so you can click through every screen.
// Usage: node scripts/seed-demo.mjs [http://localhost:8100]
// Company code: demo-pharma. Passwords: Demo@12345 (all users).
// Safe to run again: an existing demo company is upgraded (slides, specialities, clinic pins, today's plan), not duplicated.
const base = (process.argv[2] || 'http://localhost:8100').replace(/\/$/, '');
const PW = 'Demo@12345';
const CODE = 'demo-pharma';
async function api(path, { token, method = 'POST', json } = {}) {
  const res = await fetch(`${base}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: json && JSON.stringify(json) });
  const body = await res.json().catch(() => null);
  if (!res.ok) { console.log(`  skipped ${method} ${path}: ${res.status} ${body?.error || JSON.stringify(body)}`); return null; }
  return body;
}
const slidesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'demo-slides');
const iso = (d) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
const daysAgo = (n) => iso(new Date(Date.now() - n * 86400e3));
const month = daysAgo(0).slice(0, 7);

const PRODUCTS = [['Cardio Plus 10mg', 'CP10', 12, 100, 110, 150], ['GlucoCare 500', 'GC500', 12, 60, 66, 90], ['NeuroVit Forte', 'NV1', 12, 140, 154, 210], ['Aqua Syrup 100ml', 'AS100', 18, 45, 50, 75]];
// Which doctor specialities each product is detailed to ([] = every doctor).
const SHOWN_TO = { CP10: ['Cardiology', 'General Physician'], GC500: ['Diabetology', 'General Physician'], NV1: [], AS100: ['General Physician'] };
// Clinics around Bengaluru. Dr Nair has no pin yet, so the first visit shows the "set clinic location" step.
const DOCTORS = [
  ['Dr Rao', 'Indiranagar', 'A', 'Cardiology', 'ravi', [12.9719, 77.6412]],
  ['Dr Iyer', 'Koramangala', 'A', 'General Physician', 'ravi', [12.9352, 77.6245]],
  ['Dr Shetty', 'Whitefield', 'B', 'Diabetology', 'ravi', [12.9698, 77.7500]],
  ['Dr Mehta', 'Jayanagar', 'A', 'Cardiology', 'sunita', [12.9250, 77.5938]],
  ['Dr Nair', 'HSR Layout', 'B', 'General Physician', 'sunita', null],
];
async function uploadSlides(token, productId, code) {
  const fd = new FormData();
  for (const f of fs.readdirSync(slidesDir).filter((f) => f.startsWith(`${code}-`)).sort()) fd.append('images', new Blob([fs.readFileSync(path.join(slidesDir, f))], { type: 'image/png' }), f);
  const up = await fetch(`${base}/api/products/${productId}/detailing`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
  if (!up.ok) console.log(`  skipped slides for ${code}: ${up.status}`);
}

const fresh = await fetch(`${base}/api/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyName: 'Demo Pharma', companyCode: CODE, adminName: 'Anita Admin', adminUsername: 'admin', adminEmail: 'admin@demo.test', password: PW }) }).then((r) => r.ok);
const login = async (u) => (await api('/auth/login', { json: { company: CODE, username: u, password: PW } }))?.token;
const admin = await login('admin');
if (!admin) { console.error('Could not sign in as admin. If the company already exists with another password, drop the databases and retry.'); process.exit(1); }
if (!fresh) { await upgradeExisting(); process.exit(0); }
await api('/settings', { token: admin, method: 'PUT', json: { company_name: 'Demo Pharma', gst_number: '29ABCDE1234F1Z5', address: '12 MG Road, Bengaluru 560001', invoice_prefix: 'DP', professional_tax: '200', leave_entitlement: '18', geofence_radius_m: '100' } });
// The demo shows everything, so both paid add-ons are switched on.
for (const code of ['billing', 'payslips']) await api('/billing/addons', { token: admin, json: { code, enabled: true } });

const mk = async (username, fullName, role, managerIds) => (await api('/users', { token: admin, json: { username, password: PW, fullName, role, ...(managerIds && { managerIds }) } }))?.id;
const l3 = await mk('rahul', 'Rahul Regional (L3)', 'L3');
const l2 = await mk('meera', 'Meera Area (L2)', 'L2', [l3]);
const r1 = await mk('ravi', 'Ravi Kumar (L1)', 'L1', [l2]);
const r2 = await mk('sunita', 'Sunita Rao (L1)', 'L1', [l2]);

const products = [];
for (const [name, code, gst, pts, ptr, mrp] of PRODUCTS) {
  const p = await api('/products', { token: admin, json: { name, code, hsn_code: '30049099', gst_percent: gst, pts, ptr, mrp } });
  if (!p) continue;
  products.push(p.id);
  await uploadSlides(admin, p.id, code); // images in scripts/demo-slides
  await api(`/products/${p.id}/detailing-setup`, { token: admin, method: 'PUT', json: { order: products.length, specialities: SHOWN_TO[code] } });
}
const docs = [];
const userId = { ravi: r1, sunita: r2 };
for (const [name, area, cat, speciality, rep, at] of DOCTORS) {
  const d = await api('/doctors', { token: admin, json: { name, area, category: cat, speciality, assignTo: [userId[rep]] } });
  if (d) docs.push([d.id, userId[rep], at]);
}
await api('/doctors', { token: admin, json: { name: 'Dr Far (Mysuru)', hq: 'Mysuru', exStation: true, assignTo: [r1] } });
for (const [name, to] of [['Apollo Pharmacy', [r1]], ['MedPlus', [r2]]]) await api('/chemists', { token: admin, json: { name, assignTo: to } });

// Setup is complete (products, slides, team, doctor lists): start the 30-day free trial so the team can work.
await api('/onboarding/complete', { token: admin, json: { addons: ['billing', 'payslips'] } });
const rep1 = await login('ravi'), rep2 = await login('sunita'), mgr = await login('meera');
const tokenOf = new Map([[r1, rep1], [r2, rep2]]);
// Doctor calls over the last week (pinned clinic, reported from inside the geofence), then today's plan.
// Today: Dr Rao is already reported; the rest are pending, so "My day" shows both states.
for (const [i, [docId, rep, at]] of docs.entries()) {
  const token = tokenOf.get(rep);
  await api('/plans', { token, json: { date: daysAgo(0), doctorIds: [docId] } });
  if (!at) continue;
  await api(`/doctors/${docId}/location`, { token, method: 'PUT', json: { lat: at[0], lng: at[1], accuracy: 8 } });
  const near = { lat: at[0] + 0.0002, lng: at[1], accuracy: 10 }; // ~20 m from the pin
  for (const n of i === 0 ? [0, 1, 2, 4] : [1, 2, 4]) {
    await api('/visits', { token, json: { ...near, doctorId: docId, visitDate: daysAgo(n), clientRef: `demo-${docId}-${n}-seed`, productIds: products.slice(0, 2), outcome: n % 2 ? 'Prescribed' : 'Sample given' } });
  }
}
await api('/expenses', { token: rep1, json: { date: daysAgo(1), category: 'Travel', amount: 450, description: 'Auto and fuel' } });
await api('/expenses', { token: rep2, json: { date: daysAgo(2), category: 'Food', amount: 280, description: 'Lunch with doctor' } });
await api('/leaves', { token: rep2, json: { fromDate: daysAgo(-2), toDate: daysAgo(-3), leaveType: 'Casual', reason: 'Family function' } });
for (const rep of [r1, r2]) for (const p of products.slice(0, 3)) {
  await api('/targets', { token: mgr, method: 'PUT', json: { userId: rep, productId: p, month, targetQty: 200, targetValue: 25000 } });
  await api('/secondary-sales', { token: tokenOf.get(rep), json: { productId: p, qty: 40 + (p % 5) * 10, value: 5000 } });
}
// Distribution: vendor, customer, purchase, invoice, payment
const vendor = await api('/parties', { token: admin, json: { type: 'vendor', name: 'Sunrise Pharma Mfg', gstin: '29AAACS1234A1Z1', address: 'Peenya, Bengaluru', creditDays: 30 } });
const cust = await api('/parties', { token: admin, json: { type: 'customer', name: 'City Medical Stores', gstin: '29AABCC9999Z1ZA', address: 'KR Market, Bengaluru', phone: '9800000000', dlNumber: 'KA-BNG-12345', creditDays: 30 } });
if (vendor && products.length) {
  await api('/purchases', { token: admin, json: { vendorId: vendor.id, billNo: 'SPM-1001', date: daysAgo(10), lines: products.map((id, i) => ({ productId: id, batch: `B${i + 1}01`, expiry: `${new Date().getFullYear() + 2}-12-31`, qty: 500, cost: 50 + i * 20, pts: 100, ptr: 110, mrp: 150 })) } });
}
const stock = await api('/stock', { token: admin, method: 'GET' });
const batches = (Array.isArray(stock) ? stock : stock?.batches || stock?.items || []).slice(0, 2);
if (cust && batches.length) {
  const inv = await api('/invoices', { token: admin, json: { partyId: cust.id, date: daysAgo(3), billType: 'PTS', lines: batches.map((b) => ({ batchId: b.batch_id, qty: 40 })) } });
  if (inv) await api('/collections', { token: rep1, json: { invoiceId: inv.id, amount: 2000, mode: 'UPI' } });
}
printLogins();

/** Brings a demo company made by an older seed up to date for the doctor-call flow. Never duplicates rows. */
async function upgradeExisting() {
  console.log('Demo company already exists: upgrading it for the doctor-call flow and add-ons.');
  await api('/settings', { token: admin, method: 'PUT', json: { geofence_radius_m: '100' } });
  for (const code of ['billing', 'payslips']) await api('/billing/addons', { token: admin, json: { code, enabled: true } });
  const prods = (await api('/products', { token: admin, method: 'GET' })) ?? [];
  for (const [i, [, code]] of PRODUCTS.entries()) {
    const p = prods.find((x) => x.code === code);
    if (!p) continue;
    const slides = (await api(`/products/${p.id}/detailing`, { token: admin, method: 'GET' })) ?? [];
    if (!slides.length) await uploadSlides(admin, p.id, code);
    await api(`/products/${p.id}/detailing-setup`, { token: admin, method: 'PUT', json: { order: i + 1, specialities: SHOWN_TO[code] } });
  }
  const docsNow = (await api('/doctors', { token: admin, method: 'GET' })) ?? [];
  const reps = { ravi: await login('ravi'), sunita: await login('sunita') };
  for (const [name, area, cat, speciality, rep, at] of DOCTORS) {
    const d = docsNow.find((x) => x.name === name);
    if (!d) continue;
    if (!d.speciality) await api(`/doctors/${d.id}`, { token: admin, method: 'PUT', json: { name: d.name, area: d.area ?? area, category: d.category ?? cat, speciality, hq: d.hq ?? undefined, exStation: !!d.ex_station } });
    if (at && d.latitude == null) await api(`/doctors/${d.id}/location`, { token: admin, method: 'PUT', json: { lat: at[0], lng: at[1], accuracy: 8 } });
    if (reps[rep]) await api('/plans', { token: reps[rep], json: { date: daysAgo(0), doctorIds: [d.id] } });
  }
  printLogins();
}

function printLogins() {
console.log(`\nDemo ready. Open the app and sign in with company code "${CODE}", password ${PW}:
  admin  / ${PW}   (company admin)
  rahul  / ${PW}   (L3 regional manager)
  meera  / ${PW}   (L2 area manager)
  ravi   / ${PW}   (L1 field exec)
  sunita / ${PW}   (L1 field exec)`);
}
