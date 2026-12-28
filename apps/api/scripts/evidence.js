// Writes the evidence an ISO 27001 or CERT-In auditor asks for into a new folder: who has access, backups and restore drills, retention,
// incidents, operator activity and which protections are switched on. Run it every quarter and keep the folder.
//   node scripts/evidence.js [folder]
// It holds names and email addresses, so only the owner can read it: move it to where the audit papers are kept, never into git.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';
import { platform } from '../src/db/platform.js';
import { getTenant, closeAllTenantPools } from '../src/db/tenants.js';
import { latestVersion } from '../src/db/migrator.js';
import { toCsv } from '../src/lib/access.js';
import { RETENTION } from '../src/lib/retention.js';

const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const dir = path.resolve(process.argv[2] ?? path.join(config.STORAGE_DIR, '..', 'evidence', day));
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const csv = (name, rows) => {
  const cols = Object.keys(rows[0] ?? { nothing: '' });
  fs.writeFileSync(path.join(dir, `${name}.csv`), toCsv(cols.map((key) => ({ key, label: key.replace(/_/g, ' ') })), rows), { mode: 0o600 });
  return rows.length;
};
const q = async (sql, args) => (await platform.query(sql, args))[0];

const access = (await q("SELECT 'operator console' AS place, email AS login, 'superadmin' AS role, IF(disabled_at IS NULL, 'active', 'disabled') AS status, IF(totp_enabled_at IS NULL, 'no', 'yes') AS two_step, last_login_at AS last_sign_in, created_at FROM platform_admins ORDER BY email"));
const settings = [];
for (const o of await q("SELECT id, slug FROM organizations WHERE status = 'active' AND db_name IS NOT NULL ORDER BY slug")) {
  const t = await getTenant(o.id);
  if (!t) continue;
  const [users] = await t.db.query(`SELECT u.username, u.role, u.status, IF(u.totp_enabled_at IS NULL, 'no', 'yes') AS two_step, u.created_at,
      (SELECT MAX(a.created_at) FROM audit_log a WHERE a.user_id = u.id AND a.action = 'auth.login') AS last_sign_in FROM users u ORDER BY u.role = 'admin' DESC, u.username`);
  access.push(...users.map((u) => ({ place: o.slug, login: u.username, role: u.role, status: u.status, two_step: u.two_step, last_sign_in: u.last_sign_in, created_at: u.created_at })));
  const [s] = await t.db.query('SELECT `key`, value FROM settings WHERE `key` IN (?)', [[...Object.values(RETENTION).map((r) => r.key), 'require_admin_2fa']]);
  const on = Object.fromEntries(s.map((r) => [r.key, r.value]));
  settings.push({ company: o.slug, ...Object.fromEntries(Object.entries(RETENTION).map(([k, r]) => [`${k}_days`, on[r.key] ?? 'kept'])), two_step_required_for_admins: on.require_admin_2fa === '1' ? 'yes' : 'no' });
}
const counts = {
  access: csv('access', access),
  retention: csv('retention', settings),
  backups: csv('backups', await q('SELECT o.slug AS company, b.kind, b.created_at, b.status, b.bytes, b.verified_at, b.verify_error, b.offsite_at, b.offsite_error, b.drilled_at, b.drill_result FROM backups b JOIN organizations o ON o.id = b.org_id WHERE b.created_at > DATE_SUB(NOW(), INTERVAL 100 DAY) ORDER BY b.id DESC')),
  incidents: csv('incidents', await q('SELECT id, title, severity, noticed_at, affected, certin, certin_at, customers, customers_at, board, board_at, reference, root_cause, actions, contained_at, closed_at FROM incidents ORDER BY id DESC')),
  'operator-activity': csv('operator-activity', await q('SELECT a.created_at, a.admin_email, a.action, o.slug AS company, a.target_user, a.detail, a.ip FROM platform_audit a LEFT JOIN organizations o ON o.id = a.org_id WHERE a.created_at > DATE_SUB(NOW(), INTERVAL 100 DAY) ORDER BY a.id DESC')),
};
const [[v]] = await platform.query('SELECT MAX(version) AS v FROM _migrations');
const yes = (b) => (b ? 'on' : 'OFF');
const noSecond = access.filter((a) => a.status === 'active' && a.two_step === 'no' && ['superadmin', 'admin'].includes(a.role));
const [last] = await q('SELECT MAX(drilled_at) AS at FROM backups WHERE drill_result LIKE ?', ['ok:%']);
fs.writeFileSync(path.join(dir, 'summary.md'), `# DOSE evidence, ${day}

Made by scripts/evidence.js. Reviewed by: ____________________  Date: ____________

- Database version: platform ${v.v} of ${latestVersion('platform')}, companies ${latestVersion('tenant')}
- Node: ${process.version}
- Backup encryption: ${yes(config.BACKUP_ENCRYPT)}
- Off-site backups (S3): ${yes(config.BACKUP_S3_BUCKET)}
- Email: ${yes(config.SMTP_HOST)}
- Health alerts by email: ${yes(config.SMTP_HOST && config.ALERT_EMAIL)}
- Last good restore drill: ${last.at ?? 'NEVER'}
- Admins and operators without two-step sign-in: ${noSecond.length ? noSecond.map((a) => `${a.login} (${a.place})`).join(', ') : 'none'}

| File | Rows | What to check |
|---|---|---|
| access.csv | ${counts.access} | Everyone here still needs access. Disable who does not |
| retention.csv | ${counts.retention} | "kept" means the company has not chosen a time |
| backups.csv | ${counts.backups} | One good, checked backup a day per company |
| incidents.csv | ${counts.incidents} | Each one closed, with its cause and what changed |
| operator-activity.csv | ${counts['operator-activity']} | Support access and changes you recognise |
`, { mode: 0o600 });
console.log(`Evidence written to ${process.argv[2] ? 'the folder you named' : `evidence/${day}, beside the storage folder`}.`);
await closeAllTenantPools(); await platform.end();
