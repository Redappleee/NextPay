import { createApiOrder, Fault, verifyApiPayment } from '@/lib/store.mjs';

function requestOrigin(req: Request) {
  const url = new URL(req.url);
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim() || url.protocol.replace(':', '');
  const host = req.headers.get('x-forwarded-host')?.split(',')[0].trim() || req.headers.get('host') || url.host;
  return `${proto}://${host}`;
}

function apiKey(req: Request) {
  const key = req.headers.get('authorization')?.match(/^Bearer (np_test_[a-f0-9]{48})$/)?.[1];
  if (!key) throw new Fault('Sandbox bearer key required.', 401);
  return key;
}

function errorResponse(e: unknown) {
  return Response.json(
    { error: e instanceof Fault ? e.message : 'Order service unavailable.' },
    { status: e instanceof Fault ? e.status : 503 }
  );
}

export async function POST(req: Request) {
  try {
    const key = apiKey(req);
    const body = await req.json().catch(() => {
      throw new Fault('JSON body required.');
    }) || {};
    const { amount, currency = 'INR', reference, allowed_origin } = body;
    const order = await createApiOrder(
      {
        key,
        amount,
        currency,
        reference: reference ?? 'API order',
        allowedOrigin: typeof allowed_origin === 'string' ? allowed_origin : '',
      },
      req.headers.get('idempotency-key')
    );
    const origin = requestOrigin(req);
    return Response.json(
      {
        order_id: order.id,
        public_key: order.public_key,
        session_token: order.session_token,
        expires_at: order.expires_at,
        status: order.status,
        amount: Number(order.amount),
        currency: 'INR',
        reference: order.label,
        checkout_url: `${origin}/checkout/${order.id}`,
        embed_url: `${origin}/checkout/${order.id}?embed=1&session_token=${encodeURIComponent(order.session_token)}&key=${encodeURIComponent(order.public_key)}`,
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    return errorResponse(e);
  }
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const result = await verifyApiPayment({
      key: apiKey(req),
      orderId: url.searchParams.get('order_id'),
      paymentId: url.searchParams.get('payment_id') || undefined,
    });
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return errorResponse(e);
  }
}
