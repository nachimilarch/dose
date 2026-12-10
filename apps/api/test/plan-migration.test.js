import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './setup.js';

const { provisionerConnection, platform } = await import('../src/db/platform.js');

// Moving to per-user plans (platform migration 009) must not lock anything existing companies use today.
const DB = 'cipher_platform_planmig';
after(async () => { const c = await provisionerConnection(); await c.query(`DROP DATABASE IF EXISTS ${DB}`); await c.end(); await platform.end(); });

test('existing companies move to Growth (or keep Enterprise / the trial) with nothing locked', async () => {
  const c = await provisionerConnection();
  await c.query(`DROP DATABASE IF EXISTS ${DB}`);
  await c.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
  await c.query(`USE ${DB}`);
  const dir = path.resolve('../../db/platform');
  const files = fs.readdirSync(dir).filter((f) => /^\d+_/.test(f)).sort();
  for (const f of files.filter((x) => parseInt(x, 10) <= 8)) await c.query(fs.readFileSync(path.join(dir, f), 'utf8'));

  const org = async (slug, sub) => {
    const [r] = await c.query("INSERT INTO organizations (slug, name, status) VALUES (?, ?, 'active')", [slug, slug]);
    await c.query('INSERT INTO subscriptions (org_id, plan_id, status, seats, tier, teams, unit_paise, trial_ends_at) VALUES (?, (SELECT id FROM plans WHERE code = ?), ?, ?, ?, ?, ?, ?)',
      [r.insertId, sub.plan, sub.status, sub.seats, sub.tier ?? null, sub.teams ?? null, sub.unit ?? null, sub.status === 'trialing' ? new Date(Date.now() + 86400000) : null]);
    for (const a of sub.addons ?? []) await c.query('INSERT INTO org_addons (org_id, addon_code) VALUES (?, ?)', [r.insertId, a]);
    return r.insertId;
  };
  const ids = {
    starterTeam: await org('m-starter', { plan: 'starter', status: 'active', seats: 9, tier: 'starter', teams: 1, unit: 294882 }),
    growthTeam: await org('m-growth', { plan: 'growth', status: 'active', seats: 18, tier: 'growth', teams: 2, unit: 943764, addons: ['payslips', 'insights', 'billing'] }),
    legacy: await org('m-legacy', { plan: 'standard', status: 'active', seats: 25, addons: ['payslips', 'insights'] }),
    enterprise: await org('m-ent', { plan: 'enterprise', status: 'active', seats: 225, tier: 'enterprise', teams: 25, addons: ['payslips', 'insights'] }),
    trial: await org('m-trial', { plan: 'trial', status: 'trialing', seats: 5, addons: ['payslips', 'insights'] }),
  };

  await c.query(fs.readFileSync(path.join(dir, files.find((f) => parseInt(f, 10) === 9)), 'utf8'));

  const sub = async (id) => (await c.query('SELECT s.tier, s.plan_addons, s.seats, s.unit_paise, s.status, p.code AS plan FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.org_id = ?', [id]))[0][0];
  const addons = async (id) => (await c.query('SELECT addon_code FROM org_addons WHERE org_id = ? ORDER BY addon_code', [id]))[0].map((r) => r.addon_code);

  let s = await sub(ids.starterTeam);
  assert.deepEqual([s.tier, s.plan, s.seats, s.unit_paise, s.plan_addons], ['growth', 'growth', 9, 294882, null], 'Starter team plan moves up to Growth; same users, same charge until they change plan');
  assert.deepEqual(await addons(ids.starterTeam), ['insights']);
  s = await sub(ids.growthTeam);
  assert.deepEqual([s.tier, s.seats, s.unit_paise, s.plan_addons], ['growth', 18, 943764, 'billing,payslips'], 'add-ons they use are kept and recorded in the plan');
  assert.deepEqual(await addons(ids.growthTeam), ['billing', 'insights', 'payslips']);
  s = await sub(ids.legacy);
  assert.deepEqual([s.tier, s.seats, s.plan_addons], ['growth', 25, 'payslips']);
  assert.deepEqual(await addons(ids.legacy), ['insights', 'payslips']);
  s = await sub(ids.enterprise);
  assert.deepEqual([s.tier, s.seats], ['enterprise', 225]);
  assert.deepEqual(await addons(ids.enterprise), ['billing', 'insights', 'payslips'], 'Enterprise includes both add-ons');
  s = await sub(ids.trial);
  assert.deepEqual([s.tier, s.status], [null, 'trialing'], 'a trial stays a trial');
  assert.deepEqual(await addons(ids.trial), ['billing', 'insights', 'payslips'], 'the trial has every feature');

  const [plans] = await c.query("SELECT code, price_per_user_paise FROM plans WHERE code IN ('starter', 'growth', 'enterprise') ORDER BY price_per_user_paise");
  assert.deepEqual(plans.map((p) => [p.code, p.price_per_user_paise]), [['starter', 29900], ['growth', 49900], ['enterprise', 79900]]);
  const [ad] = await c.query("SELECT code, price_per_user_paise, per FROM addons WHERE code IN ('billing', 'payslips') ORDER BY code");
  assert.deepEqual(ad.map((a) => [a.code, a.price_per_user_paise, a.per]), [['billing', 9900, 'user'], ['payslips', 9900, 'user']]);
  await c.end();
});
