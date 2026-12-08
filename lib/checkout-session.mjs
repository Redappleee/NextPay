import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

function signingSecret() {
  const configured = process.env.NEXTPAY_CHECKOUT_SECRET || process.env.NEXTPAY_WEBHOOK_SECRET;
  if (configured) return configured;
  const material = process.env.MONGODB_URI || process.env.DATABASE_URL || process.env.NEXTPAY_ADMIN_IDS || 'nextpay-sandbox-checkout';
  return createHash('sha256').update(`nextpay:checkout:${material}`).digest('hex');
}

function sign(value) {
  return createHmac('sha256', signingSecret()).update(value).digest('base64url');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function publicCheckoutKey(merchantId, keyId) {
  return 'pk_test_' + createHmac('sha256', signingSecret()).update(`${merchantId}:${keyId}`).digest('hex').slice(0, 24);
}

export function normalizeOrigin(value) {
  if (!value || typeof value !== 'string') return '';
  try {
    const url = new URL(value.trim());
    if (url.origin !== value.trim()) return '';
    if (url.protocol === 'https:') return url.origin;
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return url.origin;
    return '';
  } catch {
    return '';
  }
}

export function createCheckoutToken({ orderId, merchantId, keyId, amount, allowedOrigin = '', ttlMs = 15 * 60 * 1000 }) {
  const payload = {
    v: 1,
    order_id: orderId,
    merchant: merchantId,
    key_id: keyId,
    pk: publicCheckoutKey(merchantId, keyId),
    origin: normalizeOrigin(allowedOrigin),
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return {
    token: `${encoded}.${sign(encoded)}`,
    publicKey: payload.pk,
    expiresAt: new Date(payload.exp).toISOString(),
  };
}

export function verifyCheckoutToken(token, { orderId, publicKey, origin } = {}) {
  if (!token || typeof token !== 'string') return { ok: false, error: 'Checkout session token is required.' };
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false, error: 'Invalid checkout session token.' };
  const [encoded, signature] = parts;
  if (!safeEqual(signature, sign(encoded))) return { ok: false, error: 'Invalid checkout session signature.' };
  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, error: 'Invalid checkout session payload.' };
  }
  if (!payload || payload.v !== 1 || typeof payload.exp !== 'number') {
    return { ok: false, error: 'Invalid checkout session payload.' };
  }
  if (Date.now() > payload.exp) return { ok: false, error: 'Checkout session expired. Create a new order to continue.' };
  if (orderId && payload.order_id !== orderId) return { ok: false, error: 'Checkout session does not match this order.' };
  if (publicKey && !safeEqual(payload.pk, publicKey)) return { ok: false, error: 'Invalid public checkout key.' };
  if (payload.origin && origin) {
    const normalized = normalizeOrigin(origin);
    if (!normalized || normalized !== payload.origin) {
      return { ok: false, error: 'Checkout session is not authorized for this domain.' };
    }
  }
  return { ok: true, payload };
}

export function createPaymentSignature(orderId, paymentId, amount, status) {
  return createHmac('sha256', signingSecret()).update(`${orderId}|${paymentId}|${amount}|${status}`).digest('hex');
}
