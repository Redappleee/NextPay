import { NextRequest, NextResponse } from 'next/server';
import { trustedJsonOrigin } from '@/lib/origin.mjs';
import { createDemoOrder, demoSessionInfo, Fault, verifyDemoOrder } from '@/lib/store.mjs';

export async function GET(req: NextRequest) {
  try {
    const orderId = req.nextUrl.searchParams.get('order_id');
    if (!orderId) {
      const info = await demoSessionInfo(req.cookies.get('np_session')?.value);
      return NextResponse.json(info, { headers: { 'Cache-Control': 'no-store' } });
    }
    const paymentId = req.nextUrl.searchParams.get('payment_id') || undefined;
    const result = await verifyDemoOrder({ orderId, paymentId });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Fault ? error.message : 'Verification unavailable.' },
      { status: error instanceof Fault ? error.status : 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const origin = trustedJsonOrigin(req);
  if (!origin) return NextResponse.json({ error: 'Same-origin JSON required.' }, { status: 403 });
  try {
    const body = await req.json();
    const { apiKey, amount, reference } = body || {};
    const order = await createDemoOrder(
      {
        session: req.cookies.get('np_session')?.value,
        apiKey: typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : undefined,
        amount: Number(amount),
        reference: typeof reference === 'string' && reference.trim() ? reference.trim() : 'Northstar Merch Order',
        allowedOrigin: origin.origin,
      },
      req.headers.get('idempotency-key') || crypto.randomUUID()
    );
    return NextResponse.json(order, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Fault ? error.message : 'Unable to create checkout order.' },
      { status: error instanceof Fault ? error.status : 400 }
    );
  }
}
