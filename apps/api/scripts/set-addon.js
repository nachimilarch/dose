// Switches a paid add-on on or off for one company (access only; a live Razorpay plan is not changed).
//   node scripts/set-addon.js <company-code> <billing|payslips> <on|off>
import { platform } from '../src/db/platform.js';

const [slug, code, state] = process.argv.slice(2).map((s) => (s ?? '').trim().toLowerCase());
try {
  if (!slug || !code || !['on', 'off'].includes(state)) throw new Error('Usage: node scripts/set-addon.js <company-code> <billing|payslips> <on|off>');
  const [[org]] = await platform.query('SELECT id, name FROM organizations WHERE slug = ?', [slug]);
  if (!org) throw new Error(`No company with code "${slug}".`);
  const [[addon]] = await platform.query('SELECT code, name FROM addons WHERE code = ?', [code]);
  if (!addon) throw new Error(`No add-on "${code}". Use billing or payslips.`);
  if (state === 'on') await platform.query('INSERT IGNORE INTO org_addons (org_id, addon_code) VALUES (?, ?)', [org.id, addon.code]);
  else await platform.query('DELETE FROM org_addons WHERE org_id = ? AND addon_code = ?', [org.id, addon.code]);
  await platform.query('INSERT INTO platform_audit (org_id, action, detail) VALUES (?, ?, ?)', [org.id, `addon.${state}`, `${addon.code} (set-addon script)`]);
  const [rows] = await platform.query('SELECT addon_code FROM org_addons WHERE org_id = ? ORDER BY addon_code', [org.id]);
  console.log(`${org.name}: ${addon.name} ${state}. Add-ons now: ${rows.map((r) => r.addon_code).join(', ') || 'none'} (the running app picks this up within a minute).`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await platform.end();
}
