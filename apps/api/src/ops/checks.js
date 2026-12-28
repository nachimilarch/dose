import fs from 'node:fs/promises';
import { platform } from '../db/platform.js';
import { config } from '../config.js';
import { offsiteEnabled } from '../backup/offsite.js';
import { backupDir } from '../backup/backup.js';
import { openIncidents } from '../routes/incidents.js';

const soon = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timed out')), ms).unref())]);
export const databaseUp = () => soon(platform.query('SELECT 1'), 3000).then(() => true, () => false);

/** What needs a person right now, as { key, text } lines. Run by scripts/health-alert.js from cron. */
export async function findProblems({ url = `http://127.0.0.1:${config.PORT}/api/health`, now = Date.now(), minFreePct = 10 } = {}) {
  const out = [];
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) out.push({ key: 'api', text: `The API answered ${r.status} on its health check.` });
  } catch (e) { out.push({ key: 'api', text: `The API did not answer its health check (${e.message}).` }); }
  try {
    const s = await fs.statfs(backupDir()).catch(() => fs.statfs('/'));
    const free = Math.round((s.bavail / s.blocks) * 100);
    if (free < minFreePct) out.push({ key: 'disk', text: `Only ${free}% of the server disk is free.` });
  } catch { /* not supported on this system */ }
  if (!(await databaseUp())) { out.push({ key: 'db', text: 'The database is not answering.' }); return out; }
  const [[f]] = await platform.query("SELECT COUNT(*) AS n FROM platform_audit WHERE action = 'login_failed' AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)");
  if (Number(f.n) >= 10) out.push({ key: 'operator-logins', text: `${f.n} failed sign-ins to the operator console in the last hour.` });
  for (const i of await openIncidents()) {
    for (const d of i.duties) {
      if (d.state !== 'pending' || d.dueAt - now > d.hours * 3600_000 / 3) continue; // a reminder when a third of the time is left
      out.push({ key: `incident:${i.id}:${d.key}`, text: `Incident #${i.id} "${i.title}": tell ${d.label} ${d.dueAt < now ? 'now, the time has passed' : `within ${Math.max(1, Math.round((d.dueAt - now) / 3600_000))} hours`}.` });
    }
  }
  const [rows] = await platform.query(
    `SELECT o.slug, UNIX_TIMESTAMP(b.created_at) * 1000 AS at, b.offsite_at, b.offsite_error, b.verified_at, b.verify_error, UNIX_TIMESTAMP(o.created_at) * 1000 AS since
       FROM organizations o LEFT JOIN backups b ON b.id = (SELECT MAX(x.id) FROM backups x WHERE x.org_id = o.id AND x.status = 'ok')
      WHERE o.status = 'active' AND o.db_name IS NOT NULL`);
  for (const r of rows) {
    const last = r.at ? Number(r.at) : null;
    if (now - (last ?? Number(r.since)) > 26 * 3600_000) out.push({ key: `backup:${r.slug}`, text: `${r.slug}: no good backup in the last 26 hours.` });
    else if (last && r.verify_error) out.push({ key: `verify:${r.slug}`, text: `${r.slug}: the newest backup could not be opened (${r.verify_error}).` });
    else if (last && offsiteEnabled() && !r.offsite_at) out.push({ key: `offsite:${r.slug}`, text: `${r.slug}: the newest backup is not in S3 (${r.offsite_error || 'not copied'}).` });
  }
  return out;
}
