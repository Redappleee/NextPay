import { act, Fault } from '@/lib/store.mjs';

function requestOrigin(req: Request) {
  const url = new URL(req.url);
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim() || url.protocol.replace(':', '');
  const host = req.headers.get('x-forwarded-host')?.split(',')[0].trim() || req.headers.get('host') || url.host;
  return `${proto}://${host}`;
}

export async function POST(req: Request) {
  const key = req.headers.get('authorization')?.match(/^Bearer (np_test_[a-f0-9]{48})$/)?.[1];
  if (!key) return Response.json({ error: 'Sandbox bearer key required.' }, { status: 401 });
  try {
    const body = await req.json();
    const { amount, currency, reference, mode } = body || {};
    const idempotencyKey = req.headers.get('idempotency-key');
    if (mode === 'checkout') {
      const link = await act(
        { key, session: null, publicId: null },
        { action: 'link', amount, currency: currency || 'INR', label: reference || 'API checkout' },
        idempotencyKey
      );
      const origin = requestOrigin(req);
      return Response.json(
        { ...link, checkoutUrl: `${origin}/checkout/${link.id}`, embedUrl: `${origin}/checkout/${link.id}?embed=1` },
        { status: 201 }
      );
    }
    return Response.json(
      await act(
        { key, session: null, publicId: null },
        { action: 'pay', amount, currency: currency || 'INR', reference: reference || 'API payment' },
        idempotencyKey
      ),
      { status: 201 }
    );
  } catch (e) {
    return Response.json(
      { error: e instanceof Fault ? e.message : 'Invalid payment request.' },
      { status: e instanceof Fault ? e.status : 400 }
    );
  }
}
