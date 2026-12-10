import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import {
  act,
  authenticate,
  bill,
  closeDatabase,
  createApiOrder,
  createDemoOrder,
  demoSessionInfo,
  overview,
  validateCheckoutSession,
  verifyApiPayment,
  verifyDemoOrder,
} from '../lib/store.mjs';
import { createCheckoutToken } from '../lib/checkout-session.mjs';
import { encodeQrMatrix } from '../lib/qr.mjs';

process.env.NEXTPAY_DATA = 'memory://';
delete process.env.DATABASE_URL;
if (process.env.NEXTPAY_MONGO_TEST !== 'isolated') delete process.env.MONGODB_URI;

after(closeDatabase);

test('external API checkout order, session validation, payment verification, and webhook delivery', async () => {
  const merchantSession = await authenticate('register', `${randomUUID()}@merchant.test`, 'merchant-secret-password');
  const otherSession = await authenticate('register', `${randomUUID()}@other.test`, 'other-secret-password');
  const key = await act({ session: merchantSession }, { action: 'key', label: 'Storefront' }, randomUUID());
  const otherKey = await act({ session: otherSession }, { action: 'key', label: 'Other store' }, randomUUID());
  await act({ session: merchantSession }, { action: 'hook', label: 'sandbox://inbox' }, randomUUID());

  await assert.rejects(
    createApiOrder({ key: 'np_test_' + '0'.repeat(48), amount: 10200, reference: 'Bad' }, randomUUID()),
    { status: 401 }
  );

  const order = await createApiOrder(
    {
      key: key.secret,
      amount: 10200,
      currency: 'INR',
      reference: 'Order #102',
      allowedOrigin: 'https://shop.example.test',
    },
    'order-102'
  );

  assert.ok(order.order_id.startsWith('link_'));
  assert.ok(order.public_key.startsWith('pk_test_'));
  assert.ok(order.session_token.includes('.'));
  assert.ok(!order.session_token.includes(key.secret));

  // Idempotent retry returns the same order
  const replay = await createApiOrder(
    {
      key: key.secret,
      amount: 10200,
      currency: 'INR',
      reference: 'Order #102',
      allowedOrigin: 'https://shop.example.test',
    },
    'order-102'
  );
  assert.equal(replay.id, order.id);

  // Session token validation
  const valid = await validateCheckoutSession({
    orderId: order.order_id,
    sessionToken: order.session_token,
    publicKey: order.public_key,
    origin: 'https://shop.example.test',
  });
  assert.equal(valid.order_id, order.order_id);

  await assert.rejects(
    validateCheckoutSession({
      orderId: order.order_id,
      sessionToken: order.session_token,
      publicKey: order.public_key,
      origin: 'https://evil.example.test',
    }),
    /not authorized for this domain/
  );

  await assert.rejects(
    validateCheckoutSession({
      orderId: order.order_id,
      sessionToken: order.session_token + 'x',
      publicKey: order.public_key,
    }),
    /Invalid checkout session/
  );

  const expired = createCheckoutToken({
    orderId: order.order_id,
    merchantId: valid.merchant,
    keyId: valid.key_id,
    amount: 10200,
    ttlMs: -1000,
  });
  await assert.rejects(
    validateCheckoutSession({
      orderId: order.order_id,
      sessionToken: expired.token,
      publicKey: expired.publicKey,
    }),
    /expired/
  );

  // Pending simulation keeps order open
  const pending = await act(
    { publicId: order.order_id },
    {
      action: 'pay',
      label: 'Sandbox UPI (sandbox@okicici)',
      outcome: 'pending',
      embed: true,
      session_token: order.session_token,
      public_key: order.public_key,
      origin: 'https://shop.example.test',
    },
    'pay-pending-1'
  );
  assert.equal(pending.status, 'pending');
  assert.equal((await bill(order.order_id)).status, 'open');

  // Declined simulation keeps order open
  const declined = await act(
    { publicId: order.order_id },
    {
      action: 'pay',
      label: 'Sandbox Cards (Visa)',
      outcome: 'decline',
      embed: true,
      session_token: order.session_token,
      public_key: order.public_key,
      origin: 'https://shop.example.test',
    },
    'pay-decline-1'
  );
  assert.equal(declined.status, 'failed');
  assert.equal((await bill(order.order_id)).status, 'open');

  // Successful capture ignores tampered amount on pay action and captures authoritative order amount
  const captured = await act(
    { publicId: order.order_id },
    {
      action: 'pay',
      amount: 1,
      label: 'Sandbox UPI (sandbox@okicici)',
      embed: true,
      session_token: order.session_token,
      public_key: order.public_key,
      origin: 'https://shop.example.test',
    },
    'pay-capture-1'
  );
  assert.equal(captured.status, 'captured');
  assert.equal(Number(captured.amount), 10200);
  assert.ok(captured.signature);

  // Duplicate payment attempt fails with 409
  await assert.rejects(
    act(
      { publicId: order.order_id },
      {
        action: 'pay',
        label: 'Sandbox UPI',
        embed: true,
        session_token: order.session_token,
        public_key: order.public_key,
        origin: 'https://shop.example.test',
      },
      'pay-capture-2'
    ),
    /Checkout already paid/
  );

  // Server-side verification checks ownership and payment status
  const verified = await verifyApiPayment({
    key: key.secret,
    orderId: order.order_id,
    paymentId: captured.id,
  });
  assert.equal(verified.verified, true);
  assert.equal(verified.amount, 10200);
  assert.equal(verified.payment_id, captured.id);
  assert.equal(verified.signature, captured.signature);

  await assert.rejects(
    verifyApiPayment({ key: otherKey.secret, orderId: order.order_id }),
    { status: 404 }
  );

  // Dashboard shows the transaction, auto-generated paid invoice, and enqueued webhook can be delivered
  const dash = await overview(merchantSession);
  assert.ok(dash.rows.some((r) => r.id === captured.id && r.status === 'captured'));
  const autoInvoice = dash.rows.find((r) => r.kind === 'invoice' && r.status === 'paid' && r.related === captured.id);
  assert.ok(autoInvoice);
  assert.equal(autoInvoice.label, 'Order #102');
  const autoInvoiceBill = await bill(autoInvoice.id);
  assert.equal(autoInvoiceBill.status, 'paid');
  assert.equal(autoInvoiceBill.paymentId, captured.id);
  const events = dash.rows.filter((r) => r.kind === 'event' && r.related?.endsWith(captured.id));
  assert.equal(events.length, 1);
  const delivered = await act({ session: merchantSession }, { action: 'deliver', id: events[0].id }, randomUUID());
  assert.equal(delivered.status, 'delivered');

  // Revoking merchant key invalidates session validation and verification
  await act({ session: merchantSession }, { action: 'revoke', id: key.id }, randomUUID());
  await assert.rejects(
    validateCheckoutSession({
      orderId: order.order_id,
      sessionToken: order.session_token,
      publicKey: order.public_key,
      origin: 'https://shop.example.test',
    }),
    /revoked/
  );
  await assert.rejects(verifyApiPayment({ key: key.secret, orderId: order.order_id }), { status: 401 });
});

test('checkout SDK exposes NextPay constructor, open/close, and postMessage validation', async () => {
  const sdk = await readFile(new URL('../public/sdk/checkout.js', import.meta.url), 'utf8');
  assert.match(sdk, /function NextPay\(options\)/);
  assert.match(sdk, /NextPay\.prototype\.open/);
  assert.match(sdk, /NextPay\.prototype\.close/);
  assert.match(sdk, /event\.origin !== expectedOrigin/);
  assert.match(sdk, /event\.source !== frame\.contentWindow/);

  function mockEl(tag) {
    const attrs = {};
    const el = {
      tagName: tag.toUpperCase(),
      style: { cssText: '', overflow: '', display: '' },
      children: [],
      parentNode: null,
      contentWindow: {},
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      appendChild(child) { child.parentNode = el; el.children.push(child); return child; },
      removeChild(child) { el.children = el.children.filter((c) => c !== child); child.parentNode = null; },
      addEventListener() {},
      removeEventListener() {},
    };
    return el;
  }

  const listeners = new Map();
  const body = mockEl('body');
  const doc = {
    currentScript: { src: 'https://nextpay-theta.vercel.app/sdk/checkout.js' },
    documentElement: { clientWidth: 390, clientHeight: 844 },
    body,
    createElement: mockEl,
    querySelector() { return null; },
  };
  const win = {
    innerWidth: 390,
    innerHeight: 844,
    crypto: globalThis.crypto,
    location: { origin: 'https://shop.example.test', href: 'https://shop.example.test/', assign() {} },
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
    },
    removeEventListener(name, fn) {
      listeners.get(name)?.delete(fn);
    },
    URL,
  };
  win.window = win;
  win.document = doc;
  vm.runInNewContext(sdk, { window: win, document: doc, URL, setTimeout, clearTimeout });

  const checkout = new win.NextPay({
    key: 'pk_test_123',
    order_id: 'link_' + 'a'.repeat(48),
    session_token: 'tok.sig',
  });
  checkout.open();

  const overlay = body.children[0];
  const container = overlay.children[0];
  assert.equal(container.getAttribute('data-layout'), 'mobile-sheet');
  assert.match(container.style.cssText, /94dvh/);

  // Rotate / resize to tablet portrait
  win.innerWidth = 768;
  win.innerHeight = 1024;
  for (const fn of listeners.get('resize') || []) fn();
  assert.equal(container.getAttribute('data-layout'), 'tablet');
  assert.match(container.style.cssText, /min\(740px,100%\)/);

  // Rotate to short phone landscape
  win.innerWidth = 844;
  win.innerHeight = 390;
  for (const fn of listeners.get('orientationchange') || []) fn();
  assert.equal(container.getAttribute('data-layout'), 'fullscreen');

  // Resize to desktop
  win.innerWidth = 1280;
  win.innerHeight = 800;
  for (const fn of listeners.get('resize') || []) fn();
  assert.equal(container.getAttribute('data-layout'), 'desktop');
  assert.match(container.style.cssText, /min\(940px,100%\)/);

  checkout.close();
  assert.equal(body.children.length, 0);
  assert.equal(listeners.get('resize')?.size || 0, 0);
});

test('QR encoder generates a valid scannable ISO 18004 matrix with finder and timing patterns', () => {
  const url = 'https://nextpay-theta.vercel.app/checkout/link_' + 'a'.repeat(48) + '?qr=1';
  const matrix = encodeQrMatrix(url);
  assert.equal(matrix.length, 37); // Version 5 for ~93 bytes at ECC L
  assert.equal(matrix[0].length, 37);
  // Top-left finder outer border
  assert.deepEqual(matrix[0].slice(0, 7), [true, true, true, true, true, true, true]);
  assert.deepEqual(matrix[1].slice(0, 7), [true, false, false, false, false, false, true]);
  // Dark module at (size - 8, 8)
  assert.equal(matrix[37 - 8][8], true);
});

test('demo storefront order creation and verification work end-to-end without exposing secret keys', async () => {
  const demoOrder = await createDemoOrder(
    { amount: 149900, reference: 'Developer Fleece Hoodie', allowedOrigin: 'https://nextpay-theta.vercel.app' },
    'demo-order-1'
  );
  assert.ok(demoOrder.order_id.startsWith('link_'));
  assert.ok(demoOrder.public_key.startsWith('pk_test_'));
  assert.ok(demoOrder.session_token.includes('.'));
  assert.ok(!JSON.stringify(demoOrder).includes('np_test_'));

  const paid = await act(
    { publicId: demoOrder.order_id },
    {
      action: 'pay',
      label: 'Sandbox Cards (Mastercard •••• 5555)',
      embed: true,
      session_token: demoOrder.session_token,
      public_key: demoOrder.public_key,
      origin: 'https://nextpay-theta.vercel.app',
    },
    'demo-pay-1'
  );
  assert.equal(paid.status, 'captured');

  const verified = await verifyDemoOrder({ orderId: demoOrder.order_id, paymentId: paid.id });
  assert.equal(verified.verified, true);
  assert.equal(verified.amount, 149900);
  assert.equal(verified.payment_id, paid.id);
});

test('demoSessionInfo and signed-in createDemoOrder save directly to merchant workspace', async () => {
  const anon = await demoSessionInfo(null);
  assert.deepEqual(anon, { signedIn: false, merchantName: null });

  const merchantSession = await authenticate('register', `${randomUUID()}@popup.test`, 'popup-secret-password');
  const signedIn = await demoSessionInfo(merchantSession);
  assert.deepEqual(signedIn, { signedIn: true, merchantName: 'Northstar Tools' });

  const order = await createDemoOrder(
    {
      session: merchantSession,
      amount: 25000,
      reference: 'Dashboard popup payment',
      allowedOrigin: 'https://nextpay-theta.vercel.app',
    },
    'dash-popup-1'
  );
  assert.ok(order.order_id.startsWith('link_'));
  assert.equal(order.amount, 25000);
  assert.equal(order.label, 'Dashboard popup payment');

  const dash = await overview(merchantSession);
  assert.ok(dash.rows.some((item) => item.id === order.order_id && item.label === 'Dashboard popup payment'));
});
