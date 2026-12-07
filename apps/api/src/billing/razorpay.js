import crypto from 'node:crypto';
import { config } from '../config.js';

export class RazorpayError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function rz(method, path, body) {
  const auth = Buffer.from(`${config.RAZORPAY_KEY_ID}:${config.RAZORPAY_KEY_SECRET}`).toString('base64');
  let res;
  try {
    res = await fetch(`${config.RAZORPAY_API_BASE}${path}`, {
      method,
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new RazorpayError('Could not reach the payment provider. Try again in a moment.', 502);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new RazorpayError(data?.error?.description || 'The payment provider rejected the request', res.status, data?.error?.code);
  return data;
}

export const razorpay = {
  createPlan: (body) => rz('POST', '/plans', body),
  createSubscription: (body) => rz('POST', '/subscriptions', body),
  updateSubscription: (id, body) => rz('PATCH', `/subscriptions/${id}`, body),
  cancelSubscription: (id, atCycleEnd) => rz('POST', `/subscriptions/${id}/cancel`, { cancel_at_cycle_end: atCycleEnd ? 1 : 0 }),
  fetchSubscription: (id) => rz('GET', `/subscriptions/${id}`),
  createSubscriptionAddon: (id, body) => rz('POST', `/subscriptions/${id}/addons`, body),
  deleteAddon: (id) => rz('DELETE', `/addons/${id}`),
};

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');

/** Webhook signature: HMAC-SHA256 of the RAW body using the webhook secret. */
export const verifyWebhookSignature = (rawBody, signature) =>
  Boolean(signature && config.RAZORPAY_WEBHOOK_SECRET) && safeEqual(hmac(config.RAZORPAY_WEBHOOK_SECRET, rawBody), signature);

/** Checkout-success signature for subscriptions: HMAC-SHA256 of "payment_id|subscription_id" with the API secret. */
export const verifyCheckoutSignature = (paymentId, subscriptionId, signature) =>
  Boolean(signature && config.RAZORPAY_KEY_SECRET) && safeEqual(hmac(config.RAZORPAY_KEY_SECRET, `${paymentId}|${subscriptionId}`), signature);
