import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const { createApp } = await import('../src/app.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools } = await import('../src/db/tenants.js');

let server, base;
const call = async (path, { token, method = 'GET', json, form } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  const res = await fetch(base + path, { method, headers, body });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const send = (path, token, csv, mode = 'preview', name = 'file.csv') => {
  const f = new FormData();
  f.append('file', new Blob([csv], { type: 'text/csv' }), name);
  return call(`/api/${path}/import?mode=${mode}`, { token, method: 'POST', form: f });
};
const PW = 'password-12345';
const login = async (company, username, password = PW) => (await call('/api/auth/login', { method: 'POST', json: { company, username, password } })).body.token;
let admin, adminB;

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
  const su = (code, user) => call('/api/signup', { method: 'POST', json: { companyName: `Co ${code}`, companyCode: code, adminName: 'Admin', adminUsername: user, adminEmail: `${user}@x.test`, password: PW } });
  await su('imp-a', 'adminx'); await su('imp-b', 'adminy');
  admin = await login('imp-a', 'adminx'); adminB = await login('imp-b', 'adminy');
});
after(async () => {
  const [orgs] = await platform.query('SELECT id FROM organizations');
  for (const o of orgs) await destroyOrganization(o.id);
  const conn = await provisionerConnection();
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.end();
  await closeAllTenantPools();
  await platform.end();
  server.close();
});

test('team import: preview checks everything, commit creates users who can sign in', async () => {
  const csv = [
    'username,full_name,role,designation,email,phone,manager,password',
    'meera,Meera Nair,L2,Area Manager,meera@x.test,,,',
    'ravi,Ravi Kumar,l1,Field Executive,ravi@x.test,,meera,my-own-password-1',
    'sita,Sita Rao,L1,,,,meera,',
    'adminx,Dup Admin,L1,,,,,',                 // already exists
    'tom,Tom Lee,L1,,,,ravi,',                  // manager is an L1
    'ann,Ann Bee,L1,,,,ghost,',                 // unknown manager
    'zed,Zed Zee,boss,,,,,',                    // bad role
    'loopa,Loop A,L2,,,,loopb,',
    'loopb,Loop B,L2,,,,loopa,',
  ].join('\n');
  const pre = await send('users', admin, csv);
  assert.equal(pre.status, 200);
  assert.equal(pre.body.validRows, 3);
  const msgs = pre.body.errors.map((e) => e.message).join(' | ');
  assert.match(msgs, /already exists/);
  assert.match(msgs, /not a manager/);
  assert.match(msgs, /boss|must be admin/);
  assert.match(msgs, /reporting loop/);
  assert.equal((await call('/api/users', { token: admin })).body.length, 1, 'preview created nothing');

  const done = await send('users', admin, csv, 'commit');
  assert.equal(done.body.inserted, 3);
  const gen = done.body.extra.generatedPasswords;
  assert.deepEqual(gen.map((g) => g.username).sort(), ['meera', 'sita'], 'only blank passwords are generated');
  assert.ok(await login('imp-a', 'meera', gen.find((g) => g.username === 'meera').password));
  assert.ok(await login('imp-a', 'ravi', 'my-own-password-1'));
  const users = (await call('/api/users', { token: admin })).body;
  const ravi = users.find((u) => u.username === 'ravi');
  assert.deepEqual(ravi.manager_ids, [users.find((u) => u.username === 'meera').id]);
  const [[dir]] = await platform.query("SELECT COUNT(*) AS n FROM user_directory d JOIN organizations o ON o.id = d.org_id WHERE o.slug = 'imp-a'");
  assert.equal(dir.n, 4);
  // re-uploading the same file adds nobody
  assert.equal((await send('users', admin, csv, 'commit')).body.inserted, 0);
});

test('team import refuses a file that would exceed the seat limit', async () => {
  const rows = ['username,full_name,role'];
  for (let i = 0; i < 12; i++) rows.push(`bulk${i},Bulk User ${i},L1`);
  const r = await send('users', admin, rows.join('\n'));
  assert.equal(r.status, 409);
  assert.match(r.body.error, /allows 10 active users/);
});

test('only admins may import', async () => {
  const mgr = await (async () => { const g = (await send('users', admin, 'username,full_name,role\nquinn,Quinn One,L1', 'commit')).body.extra.generatedPasswords[0]; return login('imp-a', 'quinn', g.password); })();
  assert.equal((await send('doctors', mgr, 'name\nDr X')).status, 403);
  assert.equal((await send('users', mgr, 'username,full_name,role\nz,Zed,L1')).status, 403);
});

test('doctor import: upsert without duplicates, blanks keep data, assignments, dates', async () => {
  const csv1 = [
    'code,name,category,speciality,area,phone,birthday,assigned_to',
    'D1,Dr Anil Rao,A,Cardiologist,Indiranagar,9876543210,12-04-1975,ravi',
    ',Dr Bina Shah,B,Gynaecologist,Koramangala,,1980-02-30,meera;sita', // impossible date
    ',Dr Chand Roy,C,,Jayanagar,,,ghost',                                // unknown rep
    'D1,Dr Anil Rao Again,A,,,,,',                                       // duplicate code in file
    ',Dr Esha Dutt,,,,,,',
  ].join('\n');
  const pre = await send('doctors', admin, csv1);
  assert.equal(pre.body.validRows, 2);
  const msgs = pre.body.errors.map((e) => e.message).join(' | ');
  assert.match(msgs, /not a real date/); assert.match(msgs, /no active user "ghost"/); assert.match(msgs, /Duplicate/);
  assert.equal((await call('/api/doctors', { token: admin })).body.length, 0, 'preview created nothing');

  const fixed = csv1.replace('1980-02-30', '1980-02-20').replace(',Dr Chand Roy,C,,Jayanagar,,,ghost', ',Dr Chand Roy,C,,Jayanagar,,,sita');
  const done = await send('doctors', admin, fixed, 'commit');
  assert.equal(done.body.inserted, 4); // 5 rows minus the in-file duplicate
  const list1 = (await call('/api/doctors', { token: admin })).body;
  assert.equal(list1.length, 4);
  assert.equal(list1.find((d) => d.code === 'D1').birthday, '1975-04-12', 'DD-MM-YYYY read day-first');

  // re-upload with blanks: no new rows, phone survives
  const again = await send('doctors', admin, 'code,name,phone,category\nD1,Dr Anil Rao,,B', 'commit');
  assert.deepEqual([again.body.inserted, again.body.updated], [0, 1]);
  const d1 = (await call('/api/doctors', { token: admin })).body.find((d) => d.code === 'D1');
  assert.equal(d1.phone, '9876543210'); assert.equal(d1.category, 'B');
  assert.equal((await call('/api/doctors', { token: admin })).body.length, 4);
  // a company-less match by name + area updates instead of duplicating
  const byName = await send('doctors', admin, 'name,area,hq\nDr Bina Shah,Koramangala,Bengaluru', 'commit');
  assert.equal(byName.body.updated, 1);
});

test('doctor list visibility after import: assigned rep sees them, others do not', async () => {
  for (const u of ['repone', 'reptwo']) await send('users', admin, `username,full_name,role,password\n${u},Rep ${u},L1,rep-password-123`, 'commit');
  await send('doctors', admin, 'code,name,assigned_to\nD9,Dr Nine,repone', 'commit');
  const one = await login('imp-a', 'repone', 'rep-password-123');
  const two = await login('imp-a', 'reptwo', 'rep-password-123');
  assert.deepEqual((await call('/api/doctors', { token: one })).body.map((d) => d.name), ['Dr Nine']);
  assert.equal((await call('/api/doctors', { token: two })).body.length, 0);
});

test('chemists import and visibility', async () => {
  const csv = 'code,name,address,phone,gst_number,type,assigned_to\nC1,Sri Medicals,5 Church St,9876500000,29ABCDE1234F1Z5,Retailer,repone\nC2,City Pharma,9 Park Rd,,,Stockist,';
  const pre = await send('chemists', admin, csv);
  assert.equal(pre.body.validRows, 2);
  assert.equal((await send('chemists', admin, csv, 'commit')).body.inserted, 2);
  assert.equal((await send('chemists', admin, csv, 'commit')).body.updated, 2);
  assert.equal((await call('/api/chemists', { token: admin })).body.length, 2);
  const one = await login('imp-a', 'repone', 'rep-password-123');
  assert.deepEqual((await call('/api/chemists', { token: one })).body.map((c) => c.code), ['C1']);
  assert.equal((await call('/api/chemists', { token: adminB })).body.length, 0, 'other company sees nothing');
  assert.equal((await call('/api/doctors', { token: adminB })).body.length, 0);
});

test('targets import: needs real users and products, upserts, blank achieved keeps old', async () => {
  await call('/api/products', { token: admin, method: 'POST', json: { name: 'Cardio Plus', code: 'P1', price: 120 } });
  const csv = 'username,product_code,month,target_qty,target_value,achieved_qty\nrepone,P1,2026-11,200,24000,50\nrepone,NOPE,2026-11,1,1,\nghost,P1,2026-11,1,1,\nreptwo,P1,Nov 2026,5,5,';
  const pre = await send('targets', admin, csv);
  assert.equal(pre.body.validRows, 1);
  assert.equal(pre.body.errorRows, 3);
  assert.equal((await send('targets', admin, csv, 'commit')).body.inserted, 1);
  const again = await send('targets', admin, 'username,product_code,month,target_qty,target_value\nrepone,P1,2026-11,250,30000', 'commit');
  assert.deepEqual([again.body.inserted, again.body.updated], [0, 1]);
  const one = await login('imp-a', 'repone', 'rep-password-123');
  const t = (await call('/api/targets?month=2026-11', { token: one })).body;
  assert.equal(t.length, 1);
  assert.equal(t[0].target_qty, 250); assert.equal(t[0].achieved_qty, 50, 'achieved kept');
});

test('template downloads work and bad files are rejected', async () => {
  for (const k of ['products', 'doctors', 'chemists', 'users', 'targets']) {
    const res = await fetch(`${base}/api/${k}/import/template`, { headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(res.status, 200); assert.match(await res.text(), /^[a-z_]+,/);
  }
  assert.equal((await send('doctors', admin, 'name\n', 'preview')).status, 400, 'no data rows');
  assert.equal((await send('doctors', admin, 'foo,bar\n1,2')).status, 400, 'missing name column');
});
