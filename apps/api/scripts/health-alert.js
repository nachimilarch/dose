// Emails ALERT_EMAIL when something is wrong, once per problem every 6 hours, and once when everything is fine again. Run from cron:
//   */5 * * * *  cd /path/to/apps/api && node scripts/health-alert.js >> /var/log/dose-health.log 2>&1
// It runs on the same server, so it cannot report the whole server being down: also point an outside uptime monitor at /api/health.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';
import { platform } from '../src/db/platform.js';
import { findProblems } from '../src/ops/checks.js';
import { sendMail } from '../src/mail/mailer.js';

const stateFile = path.resolve(config.STORAGE_DIR, '.health-alert.json');
let state = {};
try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* first run */ }

const problems = await findProblems();
const now = Date.now();
const due = problems.filter((p) => !state[p.key] || now - state[p.key] > 6 * 3600_000);
const recovered = !problems.length && Object.keys(state).length > 0;
const next = Object.fromEntries(problems.map((p) => [p.key, due.includes(p) ? now : state[p.key]]));
let sent = true;
if (due.length || recovered) {
  const text = recovered ? 'All DOSE checks pass again.' : problems.map((p) => `- ${p.text}`).join('\n');
  console.log(`${new Date().toISOString()} ${recovered ? 'recovered' : text}`);
  if (!config.ALERT_EMAIL) console.log('ALERT_EMAIL is not set, so nobody was told.');
  else sent = await sendMail({ to: config.ALERT_EMAIL, subject: recovered ? 'DOSE is healthy again' : `DOSE needs attention: ${due.length} new problem${due.length > 1 ? 's' : ''}`, text, html: `<pre>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>` });
}
// Remembered only when the email went out, so a failed send is tried again next time.
if (sent) { fs.mkdirSync(path.dirname(stateFile), { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(next)); }
await platform.end();
process.exit(problems.length ? 1 : 0);
