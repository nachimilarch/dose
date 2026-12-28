import { config } from '../config.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wrap = (title, bodyHtml) =>
  `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#161a22"><h2 style="margin:0 0 12px">${esc(title)}</h2>${bodyHtml}<p style="color:#6b7280;font-size:12px;margin-top:28px">Sent by DOSE. This address only sends, so replies do not reach anyone. If you did not expect this email, you can ignore it.</p></div>`;
const button = (url, label) => `<p><a href="${esc(url)}" style="display:inline-block;background:#5B52A3;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${esc(label)}</a></p><p style="font-size:13px;color:#6b7280">Or paste this link into your browser:<br>${esc(url)}</p>`;

export const appLink = (path, params) => `${config.APP_URL.replace(/\/$/, '')}${path}?${new URLSearchParams(params)}`;

export function verifyEmailMail({ name, company, url }) {
  return {
    subject: `Verify your email for ${company}`,
    text: `Hi ${name},\n\nConfirm your email address for ${company} on DOSE by opening this link (valid for 24 hours):\n${url}\n\nIf you did not create this account, ignore this email.`,
    html: wrap('Confirm your email', `<p>Hi ${esc(name)},</p><p>Confirm your email address for <strong>${esc(company)}</strong> on DOSE. The link works for 24 hours.</p>${button(url, 'Verify email')}`),
  };
}

export function resetPasswordMail({ name, company, username, url }) {
  return {
    subject: `Reset your DOSE password (${company})`,
    text: `Hi ${name},\n\nSomeone asked to reset the password for "${username}" at ${company}. Open this link within 1 hour to choose a new one:\n${url}\n\nIf this was not you, ignore this email; your password stays as it is.`,
    html: wrap('Reset your password', `<p>Hi ${esc(name)},</p><p>Someone asked to reset the password for <strong>${esc(username)}</strong> at <strong>${esc(company)}</strong>. The link works for 1 hour.</p>${button(url, 'Choose a new password')}<p>If this was not you, ignore this email. Your password stays as it is.</p>`),
  };
}

export function passwordChangedMail({ name, company }) {
  return {
    subject: `Your DOSE password was changed (${company})`,
    text: `Hi ${name},\n\nThe password for your ${company} account was just changed, and any other signed-in devices were signed out. If this was not you, reset your password now and contact your administrator.`,
    html: wrap('Your password was changed', `<p>Hi ${esc(name)},</p><p>The password for your <strong>${esc(company)}</strong> account was just changed, and other signed-in devices were signed out.</p><p>If this was not you, reset your password now and tell your administrator.</p>`),
  };
}
