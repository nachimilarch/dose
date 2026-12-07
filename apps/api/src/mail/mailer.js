import nodemailer from 'nodemailer';
import { config } from '../config.js';

/** Messages captured instead of sent (tests, and development without SMTP). */
export const outbox = [];

let transport;
const getTransport = () =>
  (transport ??= nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASS } : undefined,
  }));

/** Sends an email. Never throws: a mail problem must not break signup or reset; it is logged instead. Returns true if handed off. */
export async function sendMail({ to, subject, text, html }) {
  if (!config.SMTP_HOST) {
    outbox.push({ to, subject, text, html, at: Date.now() });
    if (outbox.length > 200) outbox.shift();
    if (config.NODE_ENV !== 'test') console.warn(`[mail] SMTP not configured, not sent. To: ${to} | ${subject}\n${text}`);
    return false;
  }
  try {
    await getTransport().sendMail({ from: config.MAIL_FROM, to, subject, text, html });
    return true;
  } catch (e) {
    console.error(`[mail] failed to send "${subject}" to ${to}: ${e.message}`);
    return false;
  }
}
