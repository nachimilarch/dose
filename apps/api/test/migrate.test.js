import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './setup.js';

const { provisionerConnection, platform } = await import('../src/db/platform.js');
const { applyMigrations, latestVersion } = await import('../src/db/migrator.js');

// A company that already existed before the pharma-workflow update (like SyvBiotech): its data must come through untouched.
const DB = 'cipher_t_premigrate';
after(async () => { const c = await provisionerConnection(); await c.query(`DROP DATABASE IF EXISTS ${DB}`); await c.end(); await platform.end(); });

test('an existing company upgrades in place: old data intact, new tables empty, defaults in place', async () => {
  const c = await provisionerConnection();
  await c.query(`DROP DATABASE IF EXISTS ${DB}`);
  await c.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
  await c.query(`USE ${DB}`);
  const dir = path.resolve('../../db/tenant');
  const old = fs.readdirSync(dir).filter((f) => /^\d+_/.test(f) && parseInt(f, 10) <= 10).sort();
  await c.query('CREATE TABLE _migrations (version INT NOT NULL PRIMARY KEY, name VARCHAR(120) NOT NULL, applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  for (const f of old) { await c.query(fs.readFileSync(path.join(dir, f), 'utf8')); await c.query('INSERT INTO _migrations (version, name) VALUES (?,?)', [parseInt(f, 10), f]); }
  // what an old company holds: a rep, a doctor (class B), a visit, an expense, a tour day and a secondary sale
  await c.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('old-rep','x','Old Rep','L1')");
  await c.query("INSERT INTO doctors (name, category, latitude, longitude) VALUES ('Dr Old','B',17.4,78.3)");
  await c.query("INSERT INTO products (code, name) VALUES ('P','Prod')");
  await c.query("INSERT INTO dcr_visits (user_id, doctor_id, visit_date) VALUES (1,1,CURDATE())");
  await c.query("INSERT INTO expenses (user_id, expense_date, category, amount) VALUES (1,CURDATE(),'Travel',250)");
  await c.query("INSERT INTO tour_plans (user_id, plan_date, work_type) VALUES (1,CURDATE(),'Field Work')");
  await c.query("INSERT INTO secondary_sales (user_id, product_id, sale_date, qty, value) VALUES (1,1,CURDATE(),5,500)");
  assert.equal((await c.query('SELECT MAX(version) AS v FROM _migrations'))[0][0].v, 10);

  const latest = await applyMigrations(c, 'tenant');
  assert.equal(latest, latestVersion('tenant'));
  assert.ok(latest >= 15);

  const one = async (sql) => (await c.query(sql))[0][0];
  assert.equal((await one('SELECT COUNT(*) AS n FROM dcr_visits')).n, 1);
  assert.equal(Number((await one('SELECT amount FROM expenses')).amount), 250);
  assert.equal((await one('SELECT auto_kind, attachment_path FROM expenses')).auto_kind, null);
  assert.equal((await one('SELECT status FROM tour_plans')).status, 'Pending');
  assert.equal((await one('SELECT order_id FROM secondary_sales')).order_id, null);
  assert.equal((await one('SELECT latitude FROM chemists LIMIT 1'))?.latitude ?? null, null);
  assert.equal((await one('SELECT COUNT(*) AS n FROM items')).n, 0);
  assert.deepEqual((await c.query('SELECT category, visits_per_month FROM call_frequency ORDER BY category'))[0].map((r) => [r.category, r.visits_per_month]), [['A', 4], ['B', 2], ['C', 1]]);
  assert.equal((await one("SELECT value FROM settings WHERE `key` = 'tour_deadline_day'")).value, '0');
  // no allowance is paid and no limit applies until an admin sets one
  const g = (await c.query('SELECT role, da_hq, ta_per_km, daily_limit, bill_required_above FROM expense_grades ORDER BY role'))[0];
  assert.deepEqual(g.map((r) => [r.role, Number(r.da_hq), Number(r.ta_per_km), r.daily_limit, r.bill_required_above]), [['L1', 0, 0, null, null], ['L2', 0, 0, null, null], ['L3', 0, 0, null, null]]);
  // running it again changes nothing
  assert.equal(await applyMigrations(c, 'tenant'), latest);
  await c.end();
});
