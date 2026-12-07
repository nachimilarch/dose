import { notify } from './notify.js';
import { todayIST } from '../lib/access.js';
import { platform } from '../db/platform.js';
import { getTenant } from '../db/tenants.js';

/** True on Sundays and listed holidays: nobody is nudged on a day off. */
async function isDayOff(db, day) {
  if (new Date(`${day}T00:00:00Z`).getUTCDay() === 0) return true;
  const [[h]] = await db.query('SELECT 1 AS x FROM holidays WHERE holiday_date = ?', [day]);
  return !!h;
}

/** Kinds: 'nudge' (clocked in but no calls yet), 'digest' (manager's team summary), 'events' (doctor birthdays / anniversaries). One company's database. */
export async function runRemindersFor(db, kind, day = todayIST()) {
  if (kind === 'events') {
    const [rows] = await db.query(
      `SELECT a.user_id, d.name, IF(DATE_FORMAT(d.birthday,'%m-%d') = DATE_FORMAT(?, '%m-%d'), 'birthday', 'wedding anniversary') AS what
         FROM doctors d JOIN doctor_assignments a ON a.doctor_id = d.id JOIN users u ON u.id = a.user_id
        WHERE d.is_active = 1 AND u.status = 'active'
          AND (DATE_FORMAT(d.birthday,'%m-%d') = DATE_FORMAT(?, '%m-%d') OR DATE_FORMAT(d.anniversary,'%m-%d') = DATE_FORMAT(?, '%m-%d'))`, [day, day, day]);
    for (const r of rows) await notify(db, r.user_id, { kind: 'event', title: `${r.name}: ${r.what} today`, body: `Today is Dr ${r.name.replace(/^Dr\.?\s*/i, '')}'s ${r.what}. A short call or message goes a long way.`, link: '/doctors' });
    return { sent: rows.length };
  }
  if (await isDayOff(db, day)) return { sent: 0, skipped: 'day off' };
  if (kind === 'nudge') {
    const [rows] = await db.query(
      `SELECT a.user_id FROM attendance a JOIN users u ON u.id = a.user_id
        WHERE a.work_date = ? AND a.status = 'Present' AND a.work_type = 'Field Work' AND u.status = 'active'
          AND NOT EXISTS (SELECT 1 FROM dcr_visits v WHERE v.user_id = a.user_id AND v.visit_date = ?)`, [day, day]);
    for (const r of rows) await notify(db, r.user_id, { kind: 'nudge', title: 'No calls logged yet', body: 'You are clocked in but have not logged a doctor call today. Log your first visit.', link: '/visit' });
    return { sent: rows.length };
  }
  if (kind === 'digest') {
    const [managers] = await db.query("SELECT DISTINCT m.manager_id FROM user_managers m JOIN users u ON u.id = m.manager_id WHERE u.status = 'active'");
    let sent = 0;
    for (const { manager_id } of managers) {
      const [team] = await db.query(
        `WITH RECURSIVE t(id) AS (SELECT user_id FROM user_managers WHERE manager_id = ? UNION SELECT m.user_id FROM user_managers m JOIN t ON m.manager_id = t.id)
         SELECT u.id, u.full_name, (SELECT COUNT(*) FROM dcr_visits v WHERE v.user_id = u.id AND v.visit_date = ?) AS calls,
                (SELECT COUNT(*) FROM attendance a WHERE a.user_id = u.id AND a.work_date = ? AND a.status IN ('Present','Half Day')) AS reported
           FROM t JOIN users u ON u.id = t.id WHERE u.status = 'active'`, [manager_id, day, day]);
      if (!team.length) continue;
      const calls = team.reduce((s, x) => s + x.calls, 0), reported = team.filter((x) => x.reported).length;
      const quiet = team.filter((x) => !x.reported).map((x) => x.full_name);
      await notify(db, manager_id, {
        kind: 'digest', title: `Team today: ${calls} calls, ${reported}/${team.length} reported`,
        body: quiet.length ? `Not reported yet: ${quiet.slice(0, 6).join(', ')}${quiet.length > 6 ? ` and ${quiet.length - 6} more` : ''}.` : 'Everyone has reported today.', link: '/reports',
      });
      sent++;
    }
    return { sent };
  }
  throw new Error(`Unknown reminder kind: ${kind}`);
}

/** Runs one kind across every active company. A failing company never stops the others. */
export async function runReminders(kind, day = todayIST()) {
  const [orgs] = await platform.query("SELECT id, slug FROM organizations WHERE status = 'active'");
  const out = { companies: 0, failed: [] };
  for (const o of orgs) {
    try {
      const t = await getTenant(o.id);
      if (!t) continue;
      await runRemindersFor(t.db, kind, day);
      out.companies++;
    } catch (e) {
      out.failed.push({ slug: o.slug, error: e.message });
      console.error(`[reminders:${kind}] ${o.slug}: ${e.message}`);
    }
  }
  return out;
}
