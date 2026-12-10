import {after} from 'next/server';
import { act, createApiOrder, Fault, verifyApiPayment,dispatchWebhooks } from '@/lib/store.mjs';

function requestOrigin(req: Request) {
  const url = new URL(req.url);
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim() || url.protocol.replace(':', '');
  const host = req.headers.get('x-forwarded-host')?.split(',')[0].trim() || req.headers.get('host') || url.host;
  return `${proto}://${host}`;
}

function bearerKey(req: Request) {
  return req.headers.get('authorization')?.match(/^Bearer (np_test_[a-f0-9]{48})$/)?.[1] || null;
}

export async function GET(req: Request) {
  const key = bearerKey(req);
  if (!key) return Response.json({ error: 'Sandbox bearer key required.' }, { status: 401 });
  try {
    const url = new URL(req.url);
    const orderId = url.searchParams.get('order_id');
    const paymentId = url.searchParams.get('payment_id') || undefined;
    const result = await verifyApiPayment({ key, orderId, paymentId });
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json(
      { error: e instanceof Fault ? e.message : 'Invalid verification request.' },
      { status: e instanceof Fault ? e.status : 400 }
    );
  }
}

export async function POST(req: Request) {
  const key = bearerKey(req);
  if (!key) return Response.json({ error: 'Sandbox bearer key required.' }, { status: 401 });
  try {
    const body = await req.json();
    const { amount, currency, reference, mode, allowed_origin } = body || {};
    const idempotencyKey = req.headers.get('idempotency-key');
    if (mode === 'checkout') {
      const order = await createApiOrder(
        {
          key,
          amount,
          currency: currency || 'INR',
          reference: reference || 'API checkout',
          allowedOrigin: typeof allowed_origin === 'string' ? allowed_origin : '',
        },
        idempotencyKey
      );
      const origin = requestOrigin(req);
      return Response.json(
        {
          ...order,
          checkoutUrl: `${origin}/checkout/${order.id}`,
          embedUrl: `${origin}/checkout/${order.id}?embed=1&session_token=${encodeURIComponent(order.session_token)}&key=${encodeURIComponent(order.public_key)}`,
        },
        { status: 201 }
      );
    }
    const payment=await act(
        { key, session: null, publicId: null },
        { action: 'pay', amount, currency: currency || 'INR', reference: reference || 'API payment' },
        idempotencyKey
      );
    after(async()=>{await dispatchWebhooks();});
    return Response.json(payment,{status:201});
  } catch (e) {
    return Response.json(
      { error: e instanceof Fault ? e.message : 'Invalid payment request.' },
      { status: e instanceof Fault ? e.status : 400 }
    );
  }
}
