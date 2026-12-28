# Running DOSE safely

What has to be set up once on the server, what runs by itself, and what a person does each quarter.
Commands run in `apps/api` on the server. `<...>` means fill in your own value. Never commit real values.

## 1. Off-site backups (once)
Without this, every backup is on the same disk as the database.

1. Create a private S3 bucket in **ap-south-1 (Mumbai)**, so customer data stays in India. Block all public access, turn on versioning.
2. Add a lifecycle rule on the prefix `dose-backups/`: delete objects, and old versions, after 90 days. This matches the 90 days promised in the Privacy Policy.
3. Give the EC2 instance an IAM role with only this policy. It cannot delete, so a break-in on the server cannot wipe the copies:
   ```json
   { "Version": "2012-10-17", "Statement": [
     { "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject"], "Resource": "arn:aws:s3:::<bucket>/dose-backups/*" } ] }
   ```
4. In the server `.env`: `BACKUP_S3_BUCKET=<bucket>`. Restart (`pm2 restart dose-api`), then run `node scripts/backup-tenants.js` once and `node scripts/verify-backups.js --offsite`.
5. Keep a copy of `MASTER_KEY` in a password manager, away from the server. **Without it no backup, and no sealed bank or PAN number, can ever be read.**

Files are encrypted before they leave the server. The nightly job opens each new backup and compares it with what was saved, then copies it.

## 2. Email and alerts (once)
- Email, from a terminal on the server. It asks for the mailbox password without showing it, signs in, sends you a test, then saves:
  `node scripts/setup-email.js --host email-smtp.ap-south-1.amazonaws.com --user <SES SMTP user name> --from <sender address> --test <your address> --alert <who gets woken up>`, then `pm2 restart dose-api`.
- DOSE sends through Amazon SES (Mumbai) and receives nothing: there is no mailbox behind the sender address, so replies bounce.
- `--alert` above sets `ALERT_EMAIL`. The health check below also reminds that person of incident deadlines.
- An outside monitor (any uptime service) on `https://<host>/api/health`, every 5 minutes. It answers 503 when the database is down.
  The server cannot report its own death, so this one is not optional.

## 3. Node version and cron (India time)
The times below are India time. This server's clock is UTC and its cron ignores `CRON_TZ`, so write each line 5 hours 30 minutes earlier: 02:00 India time is `30 20 * * *`.

DOSE needs Node 22. Other apps on the server use its default Node, so DOSE has its own at `/opt/node22/bin/node`:
pm2 must run `dose-api` with it, and so must every DOSE cron line below (`node` there means that path).
`deploy-ec2.sh` checks this and stops if it is not so. Do not remove `/opt/node22`.
```
0 2 * * *    cd <apps/api> && node scripts/backup-tenants.js    # back up, check, copy off-site
30 2 * * *   cd <apps/api> && node scripts/apply-retention.js   # delete what is past its keep-for date
*/5 * * * *  cd <apps/api> && node scripts/health-alert.js      # email ALERT_EMAIL: API, database, disk, missed or bad backups
```

## 4. Razorpay
Add the event `refund.processed` to the existing webhook. A refund then gets its own GST credit note, numbered without gaps.

## 5. Every quarter
| Check | How | Keep |
|---|---|---|
| Restore drill | `node scripts/restore-drill.js --offsite`: loads each newest backup into a spare database, compares it and drops it | Kept with the backup, and in the evidence pack |
| Evidence pack | `node scripts/evidence.js`: access list, backups, drills, retention, incidents, operator activity | The folder, with your signature on `summary.md` |
| Server | `sudo bash scripts/server-check.sh`: clock, SSH, updates, log keeping, open ports, TLS | The output, with nothing marked FIX |
| Who has access | `access.csv` in the evidence pack, plus SSH keys, AWS, Cloudflare and GitHub users. Remove whoever no longer needs it | The list, signed off |
| Package list (SBOM) | Download it from the newest "Security" run on GitHub | With each release |
| Packages | The weekly CI run, or `npm audit` in both apps | Fix high ones within 30 days, critical within 7 |

## 6. If something goes wrong
0. **Record it** in the operator console, Incidents. It works out every deadline below and the alerts remind you. Once a year, do a practice run.
1. **Contain:** suspend the company in the console, or stop the API. Do not delete anything: copy logs and take a snapshot first.
2. **CERT-In: within 6 hours** of noticing a reportable incident (a break-in, data leak, ransomware and so on), using the form on cert-in.org.in.
3. **Affected customers without undue delay.** They have their own duty to tell the Data Protection Board and their people.
4. Write down what happened, when it was noticed, what was reached and what changed afterwards.

The Data Protection Board gets full details **within 72 hours** when personal data Milarch is responsible for was reached (DPDP Rules 2025).

Logs: CERT-In asks for 180 days of system logs kept in India. Set nginx, pm2 and system log rotation to at least 180 days.
DOSE's own sign-in and change log is kept unless a company sets a shorter time (one year at least).

## 7. Release that adds migrations 012 (platform) and 022 (company)
- The migration encrypts existing bank account, PAN, UAN and ESI numbers in place. **Going back to older code shows them as `enc1:...`.**
  If you must go back, restore the database dump taken by `deploy-ec2.sh` with it.
- The AI assistant is off for every company until its admin reads what is sent and turns it on in Privacy & data.
- Invoice prefixes longer than 4 characters keep working; a new prefix can have at most 4, because GST allows 16 characters in the number.
- Anyone still using an old open tab should reload it once.
