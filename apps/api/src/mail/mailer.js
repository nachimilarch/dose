import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { config } from '../config.js';

/** Messages captured instead of sent (tests, and development without SMTP). */
export const outbox = [];

/** Settings for a mail server. Without TLS from the start (port 587) it must switch to TLS before the password is sent; only this machine is exempt. */
export const smtpOptions = ({ host, port, secure, user, pass }) => ({
  host, port, secure,
  requireTLS: !secure && !['127.0.0.1', '::1', 'localhost'].includes(host),
  auth: user ? { user, pass } : undefined,
  connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
});

let transport;
const getTransport = () =>
  (transport ??= nodemailer.createTransport(smtpOptions({ host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_SECURE, user: config.SMTP_USER, pass: config.SMTP_PASS })));

/** Logs are kept for months, so they name the kind of message and the mail server's code, never the person or the server's own words (which quote the address). */
const oneLine = (s) => String(s).replace(/[\r\n]+/g, ' ');

/** Sends an email. Never throws: a mail problem must not break signup or reset; it is logged instead. Returns true if handed off. */
export async function sendMail({ to, subject, text, html }) {
  if (!config.SMTP_HOST) {
    outbox.push({ to, subject, text, html, at: Date.now() });
    if (outbox.length > 200) outbox.shift();
    // The text can hold a working reset link, so it never goes to a log. On a developer's own machine it goes to a file in the storage folder.
    if (config.NODE_ENV === 'development') {
      fs.mkdirSync(config.STORAGE_DIR, { recursive: true });
      fs.appendFileSync(path.join(config.STORAGE_DIR, 'dev-mail.txt'), `To: ${to}\nSubject: ${subject}\n\n${text}\n\n----\n`, { mode: 0o600 });
    }
    if (config.NODE_ENV !== 'test') console.warn(`[mail] SMTP not configured, not sent: ${oneLine(subject)}${config.NODE_ENV === 'development' ? ' (see dev-mail.txt in the storage folder)' : ''}`);
    return false;
  }
  try {
    await getTransport().sendMail({ from: config.MAIL_FROM, to, subject, text, html });
    return true;
  } catch (e) {
    console.error(`[mail] failed to send "${oneLine(subject)}": ${oneLine(e.code ?? 'unknown')} ${Number(e.responseCode) || ''}`);
    return false;
  }
}
