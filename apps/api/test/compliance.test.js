import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { boot, AT, NEAR, today, PW } from './kit.js';

const { sealExisting, isSealed, unseal } = await import('../src/lib/sealed.js');
const { fyRange } = await import('../src/lib/ucpmp.js');
let k, call, t, id, db;
before(async () => { k = await boot('comply-co'); ({ call, t, id } = k); db = await k.tenantDb(); });
after(() => k.stop());

test('PAN, bank, UAN and ESI numbers are encrypted in the database and readable to HR, on payslips and in exports', async () => {
  const mine = { pan: 'ABCDE1234F', accountNo: '50100123456789', uan: '100200300400', esiNo: '3100123456' };
  assert.equal((await call(`/api/hr/employees/${id.rep}`, t.admin, 'PUT', { ...mine, basic: 30000 })).status, 200);
  const raw = async () => (await db.query('SELECT account_no, pan, uan, esi_no FROM employee_profiles WHERE user_id = ?', [id.rep]))[0][0];
  assert.ok(Object.values(await raw()).every(isSealed), 'nothing readable in the table');
  const seen = (await call('/api/hr/employees', t.admin)).body.find((e) => e.id === id.rep);
  assert.deepEqual([seen.pan, seen.account_no, seen.uan, seen.esi_no], [mine.pan, mine.accountNo, mine.uan, mine.esiNo]);

  assert.equal((await call('/api/hr/payslips', t.admin, 'POST', { userId: id.rep, month: today.slice(0, 7) })).status, 201);
  const [[slip]] = await db.query('SELECT id, snapshot FROM payslips WHERE user_id = ?', [id.rep]);
  for (const v of Object.values(mine)) assert.ok(!slip.snapshot.includes(v), 'not readable inside the saved payslip');
  const html = (await call(`/api/payslips/${slip.id}/html`, t.rep)).body;
  for (const v of Object.values(mine)) assert.ok(html.includes(v), 'the payslip itself shows it');
  const own = JSON.stringify((await call('/api/privacy/me/export', t.rep)).body);
  assert.ok(own.includes(mine.pan) && own.includes(mine.accountNo) && !own.includes('enc1:'), 'a person can read their own export');

  // Rows from before sealing: read as they are, sealed by the migration step, and left alone the second time.
  const plain = JSON.parse(slip.snapshot); for (const f of ['pan', 'accountNo', 'uan', 'esiNo']) plain.employee[f] = unseal(plain.employee[f]);
  await db.query('UPDATE employee_profiles SET pan = ?, account_no = ? WHERE user_id = ?', [mine.pan, mine.accountNo, id.rep]);
  await db.query('UPDATE payslips SET snapshot = ? WHERE id = ?', [JSON.stringify(plain), slip.id]);
  assert.equal((await call('/api/hr/employees', t.admin)).body.find((e) => e.id === id.rep).pan, mine.pan);
  assert.equal(await sealExisting(db), 2);
  assert.ok(Object.values(await raw()).every(isSealed));
  assert.equal(await sealExisting(db), 0);
  assert.ok((await call(`/api/payslips/${slip.id}/html`, t.rep)).body.includes(mine.accountNo));
});

test('the company export holds readable pay details and no sign-in secrets', async () => {
  await db.query("UPDATE users SET totp_secret_enc = 'TOTP-SECRET', totp_recovery = '[\"RECOVERY-HASH\"]' WHERE id = ?", [id.lone]);
  const res = await call('/api/export', t.admin, 'GET', undefined, { raw: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-'));
  fs.writeFileSync(path.join(dir, 'x.tgz'), Buffer.from(await res.arrayBuffer()));
  await (await import('tar')).extract({ file: path.join(dir, 'x.tgz'), cwd: dir });
  const read = (n) => fs.readFileSync(path.join(dir, 'data', `${n}.ndjson`), 'utf8');
  assert.ok(read('employee_profiles').includes('ABCDE1234F')); assert.ok(!read('payslips').includes('enc1:'));
  assert.doesNotMatch(read('users'), /TOTP-SECRET|RECOVERY-HASH/);
  fs.rmSync(dir, { recursive: true, force: true });
  await db.query('UPDATE users SET totp_secret_enc = NULL, totp_recovery = NULL WHERE id = ?', [id.lone]);
});

test('anyone can send a privacy request about themselves and see its answer', async () => {
  assert.equal((await call('/api/privacy/me/requests', t.rep, 'POST', { kind: 'correction', details: '' })).status, 400);
  const r = await call('/api/privacy/me/requests', t.rep, 'POST', { kind: 'correction', details: 'My phone number is wrong' });
  assert.equal(r.status, 201); assert.equal(r.body.dueDays, 30);
  assert.equal((await call('/api/privacy/me/requests', t.rep2)).body.length, 0, 'private to the person');
  const all = (await call('/api/privacy/requests', t.admin)).body;
  assert.equal(all.find((x) => x.id === r.body.id).subject_name, 'prep person');
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE title = 'New privacy request'"))[0].length, 'the admin is told');
  await call(`/api/privacy/requests/${r.body.id}`, t.admin, 'PATCH', { status: 'done', outcome: 'Phone number corrected' });
  const mine = (await call('/api/privacy/me/requests', t.rep)).body[0];
  assert.deepEqual([mine.status, mine.outcome], ['done', 'Phone number corrected']);
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE user_id = ? AND title = 'Your privacy request was answered'", [id.rep]))[0].length);
});

test('UCPMP: 12 packs of a drug per doctor per year, across reps and pack names; reminders up to Rs 1,000; yearly report', async () => {
  const item = async (b) => (await call('/api/items', t.admin, 'POST', b));
  const s1 = (await item({ kind: 'sample', name: 'Cardio 10s', productId: id.product, unitValue: 25 })).body.id;
  const s2 = (await item({ kind: 'sample', name: 'Cardio 5s', productId: id.product, unitValue: 15 })).body.id;
  assert.equal((await item({ kind: 'gift', name: 'Gold watch', unitValue: 5000 })).status, 400);
  const diary = (await item({ kind: 'gift', name: 'Diary', unitValue: 300 })).body.id;
  assert.equal((await call(`/api/items/${diary}`, t.admin, 'PATCH', { unitValue: 1500 })).status, 400);
  for (const [u, i] of [[id.rep, s1], [id.rep2, s2], [id.rep, diary]]) await call('/api/items/issue', t.mgr, 'POST', { userId: u, itemId: i, qty: 50 });
  const doc = (await call('/api/doctors', t.admin, 'POST', { name: 'Dr Limit', category: 'A', assignTo: [id.rep, id.rep2] })).body.id;
  await call(`/api/doctors/${doc}/location`, t.rep, 'PUT', { ...AT, accuracy: 8 });

  const first = await call('/api/visits', t.rep, 'POST', { doctorId: doc, ...NEAR, items: [{ itemId: s1, qty: 10 }, { itemId: diary, qty: 1 }] });
  assert.equal(first.status, 201); assert.equal(first.body.warnings, undefined);
  const kit = (await call(`/api/doctors/${doc}/visit-kit`, t.rep2)).body.items.find((i) => i.id === s2);
  assert.deepEqual([kit.givenThisYear, kit.yearlyLimit], [10, 12], 'the other rep sees what was already given');
  await call('/api/settings', t.admin, 'PUT', { sample_limit_mode: 'block' });
  const no = await call('/api/visits', t.rep2, 'POST', { doctorId: doc, ...NEAR, items: [{ itemId: s2, qty: 3 }] });
  assert.deepEqual([no.status, no.body.code], [409, 'SAMPLE_LIMIT']);
  assert.equal((await call(`/api/visits?from=${today}`, t.rep2)).body.length, 0, 'nothing half-saved');
  await call('/api/settings', t.admin, 'PUT', { sample_limit_mode: 'warn' });
  const yes = await call('/api/visits', t.rep2, 'POST', { doctorId: doc, ...NEAR, items: [{ itemId: s2, qty: 3 }] });
  assert.equal(yes.status, 201); assert.match(yes.body.warnings[0], /10 packs already given this year, 3 more/);

  const rep = (await call('/api/items/ucpmp', t.admin)).body;
  const row = rep.rows.find((r) => r.kind === 'sample');
  assert.deepEqual([row.doctor, row.item, row.qty, row.value, row.over], ['Dr Limit', 'Cardio Plus', 13, 295, true]);
  assert.deepEqual(rep.totals, { sampleValue: 295, reminderValue: 300, overLimit: 1, valueMissing: 0 });
  assert.equal((await call('/api/items/ucpmp?year=2020', t.admin)).body.rows.length, 0);
  assert.equal((await call('/api/items/ucpmp', t.mgr)).status, 403);
  const csv = (await call('/api/items/ucpmp?format=csv&detail=1', t.admin)).body;
  assert.match(csv, /Dr Limit/); assert.equal(csv.trim().split('\n').length, 4, 'a line for each handover');
  assert.deepEqual([fyRange('2027-03-31').label, fyRange('2027-04-01').label], ['2026-27', '2027-28']);
});

test('customer invoices print the place of supply, drug licence, reverse charge and signatory', async () => {
  await call('/api/settings', t.admin, 'PUT', { gst_number: '36AAOCM4584C1Z8', dl_number: 'TS/HYD/2026-1' });
  assert.equal((await call('/api/settings', t.admin, 'PUT', { invoice_prefix: 'TOOLONG' })).status, 400, 'GST allows 16 characters for the whole number');
  const { renderDocument } = await import('../src/lib/invoiceHtml.js');
  const { sellerInfo } = await import('../src/lib/books.js');
  const html = renderDocument({ title: 'TAX INVOICE', seller: await sellerInfo(db), party: { name: 'B', gstin: '29ABCDE1234F1Z5' }, no: '2026-27/1', date: today, lines: [], totals: { taxable: 0, gst: 0, grand: 0 }, intra: false });
  assert.match(html, /Place of supply: Karnataka \(29\)/); assert.match(html, /DL: TS\/HYD\/2026-1/); assert.match(html, /Reverse charge: No/); assert.match(html, /Authorised signatory/);
});

test('health check, security.txt, and backups that are opened, copied off the server and watched', async () => {
  assert.deepEqual((await call('/api/health')).body, { status: 'ok' });
  const sec = (await call('/.well-known/security.txt')).body;
  assert.match(sec, /^Contact: mailto:/); assert.ok(new Date(sec.match(/Expires: (.*)/)[1]) > new Date());

  const stored = new Map(); let down = false;
  const s3 = http.createServer((req, res) => {
    const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => {
      if (down) { res.statusCode = 403; return res.end('<Error><Code>AccessDenied</Code><Message>no</Message></Error>'); }
      const key = decodeURIComponent(req.url.split('?')[0]);
      if (req.method === 'PUT') { stored.set(key, { size: Number(req.headers['x-amz-decoded-content-length'] || req.headers['content-length']), sse: req.headers['x-amz-server-side-encryption'] }); }
      res.end();
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => s3.once('listening', r));
  const { config } = await import('../src/config.js');
  Object.assign(process.env, { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test' });
  Object.assign(config, { BACKUP_S3_BUCKET: 'dose-test', BACKUP_S3_ENDPOINT: `http://127.0.0.1:${s3.address().port}` });
  const { backupAll, verifyBackup, backupDir } = await import('../src/backup/backup.js');
  const { findProblems } = await import('../src/ops/checks.js');
  const problems = async (o) => (await findProblems({ url: 'data:,ok', minFreePct: 0, ...o })).map((p) => p.key);

  const good = await backupAll({ log: () => {} });
  assert.deepEqual([good.ok, good.failed], [2, []]);
  const [rows] = await k.platform.query('SELECT id, file_name, bytes, verified_at, offsite_at FROM backups ORDER BY id');
  assert.ok(rows.every((r) => r.verified_at && r.offsite_at));
  const copy = stored.get(`/dose-test/dose-backups/${rows[0].file_name}`);
  assert.deepEqual([copy.size, copy.sse], [Number(rows[0].bytes), 'AES256']);
  assert.deepEqual(await problems(), []);
  assert.equal((await problems({ now: Date.now() + 30 * 3600_000 })).filter((x) => x.startsWith('backup:')).length, 2, 'a missed night is noticed');
  assert.ok((await problems({ url: 'http://127.0.0.1:1/' })).includes('api'));

  down = true;
  const bad = await backupAll({ log: () => {} });
  assert.equal(bad.failed.length, 2); assert.match(bad.failed[0].error, /copy to S3 failed/);
  assert.equal((await problems()).filter((x) => x.startsWith('offsite:')).length, 2);
  down = false;

  const f = path.join(backupDir(), rows[0].file_name), buf = fs.readFileSync(f); buf[buf.length >> 1] ^= 0xff; fs.writeFileSync(f, buf);
  await assert.rejects(verifyBackup(rows[0].id, f), /hash differs/);
  config.BACKUP_S3_BUCKET = undefined; config.BACKUP_S3_ENDPOINT = undefined; s3.close();
});

test('company settings: saving the whole page works whatever other screens stored, and an old long prefix does not block it', async () => {
  await db.query("INSERT INTO settings (`key`, value) VALUES ('retention_location_days','365'), ('require_admin_2fa','0'), ('invoice_prefix','OLDLONG/') ON DUPLICATE KEY UPDATE value = VALUES(value)");
  const { logo_url: _l, ...page } = (await call('/api/settings', t.admin)).body;
  assert.ok(!('require_admin_2fa' in page) && !('retention_location_days' in page));
  assert.equal((await call('/api/settings', t.admin, 'PUT', { ...page, dl_number: 'TS/20B/1' })).status, 200);
  assert.equal((await call('/api/settings', t.admin)).body.dl_number, 'TS/20B/1');
  assert.equal((await call('/api/settings', t.admin, 'PUT', { ...page, invoice_prefix: 'NEWLONG' })).status, 400);
  assert.equal((await call('/api/settings', t.admin, 'PUT', { require_admin_2fa: '1' })).status, 400, 'rules with their own checks cannot be set from here');
});
