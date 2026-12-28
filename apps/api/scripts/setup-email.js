// Turns on real email. Asks for the mailbox password without showing it, signs in to the mail server, sends one test message,
// and only then saves the settings in this folder's .env. Nothing is changed if any step fails.
//   npm run setup-email -- --host smtp.titan.email --port 465 --user no-reply@example.com --test you@example.com [--alert you@example.com]
// --from <address> is for services whose sign-in name is not an address, such as Amazon SES (email-smtp.ap-south-1.amazonaws.com).
// --alert also sets ALERT_EMAIL, the person scripts/health-alert.js writes to. The password is never shown, logged or passed on the command line.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import nodemailer from 'nodemailer';
import { smtpOptions } from '../src/mail/mailer.js';
import { setEnv } from './lib/envFile.js';
import { hidden } from './lib/prompt.js';

const file = path.resolve('.env');
try {
  const { values: v } = parseArgs({ options: { host: { type: 'string' }, port: { type: 'string', default: '465' }, user: { type: 'string' }, from: { type: 'string' }, name: { type: 'string', default: 'DOSE' }, test: { type: 'string' }, alert: { type: 'string' } } });
  const address = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
  const sender = v.from ?? v.user;
  if (!v.host || !v.user || !address.test(sender ?? '') || !address.test(v.test ?? '') || (v.alert && !address.test(v.alert)))
    throw new Error('Usage: npm run setup-email -- --host <server> --port 465 --user <mailbox or sign-in name> [--from <address>] --test <your own address> [--alert <who gets alerts>]');
  if (!fs.existsSync(file)) throw new Error(`No .env in ${path.dirname(file)}. Run this in apps/api.`);
  const pass = process.env.SMTP_PASS_INPUT || (await hidden(`Password of ${v.user} (nothing is shown as you type): `));
  if (!pass) throw new Error('No password given. Nothing was changed.');
  const port = Number(v.port), secure = port === 465;
  const from = `${v.name} <${sender}>`;
  const mail = nodemailer.createTransport(smtpOptions({ host: v.host, port, secure, user: v.user, pass }));
  await mail.verify().catch((e) => { throw new Error(`The mail server refused: ${e.message}\nNothing was changed. Check the password, and that the mailbox allows other mail apps.`); });
  console.log(`Signed in to ${v.host}.`);
  await mail.sendMail({ from, to: v.test, subject: 'DOSE email works', text: 'This is the test message from DOSE. Password resets, email checks and alerts will come from this address.' });
  console.log(`Test message sent to ${v.test}.`);
  setEnv(file, { SMTP_HOST: v.host, SMTP_PORT: String(port), SMTP_SECURE: String(secure), SMTP_USER: v.user, SMTP_PASS: pass, MAIL_FROM: from, ...(v.alert && { ALERT_EMAIL: v.alert }) });
  console.log('Saved in .env. Now restart DOSE: pm2 restart dose-api');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
