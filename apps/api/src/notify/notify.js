import { config } from '../config.js';

/**
 * In-app notification + best-effort device push (Expo) for the given users of one company.
 * Never throws: a notification problem must not break the action that caused it.
 */
export async function notify(db, userIds, { title, body, kind = 'info', link = null }) {
  const ids = [...new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean))];
  if (!ids.length) return 0;
  try {
    const t = String(title).slice(0, 120), b = String(body).slice(0, 500);
    await db.query('INSERT INTO notifications (user_id, kind, title, body, link) VALUES ?', [ids.map((id) => [id, kind, t, b, link])]);
    const [tokens] = await db.query('SELECT token FROM push_tokens WHERE user_id IN (?)', [ids]);
    const valid = tokens.map((r) => r.token).filter((x) => /^Expo(nent)?PushToken\[.+\]$/.test(x));
    if (valid.length) {
      // Expo accepts up to 100 messages per request.
      for (let i = 0; i < valid.length; i += 100) {
        await fetch(config.EXPO_PUSH_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(valid.slice(i, i + 100).map((to) => ({ to, title: t, body: b, sound: 'default', data: { link } }))),
          signal: AbortSignal.timeout(8000),
        }).catch((e) => console.warn(`[push] ${e.message}`));
      }
    }
    return ids.length;
  } catch (e) {
    console.error(`[notify] ${e.message}`);
    return 0;
  }
}

/** Optional WhatsApp template message (Meta Cloud API). Off unless the platform operator set both WHATSAPP_* values. */
export async function sendWhatsAppTemplate(phone, template, params = [], language = 'en') {
  if (!config.WHATSAPP_PHONE_NUMBER_ID || !config.WHATSAPP_ACCESS_TOKEN) return false;
  const to = String(phone || '').replace(/\D/g, '');
  const full = to.length === 10 ? `91${to}` : to;
  if (full.length < 11) return false;
  try {
    const r = await fetch(`https://graph.facebook.com/${config.WHATSAPP_API_VERSION}/${config.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: full, type: 'template',
        template: { name: template, language: { code: language }, components: params.length ? [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: String(p) })) }] : undefined },
      }),
      signal: AbortSignal.timeout(10000),
    });
    return r.ok;
  } catch {
    return false;
  }
}
