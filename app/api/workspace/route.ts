import { after, NextRequest, NextResponse } from 'next/server';
import {trustedJsonOrigin} from '@/lib/origin.mjs';
import { act, bill, Fault, overview,dispatchWebhooks } from '@/lib/store.mjs';

function failure(error: unknown) {
  return NextResponse.json({error:error instanceof Fault ? error.message : 'The sandbox could not complete this request.'},{status:error instanceof Fault ? error.status : 500});
}
export async function GET(req: NextRequest) {
  try {
    const checkout=req.nextUrl.searchParams.get('checkout');
    if(checkout) return NextResponse.json(await bill(checkout),{headers:{'Cache-Control':'no-store'}});
    const session=req.cookies.get('np_session')?.value;
    const response=NextResponse.json(await overview(session),{headers:{'Cache-Control':'no-store'}});
    return response;
  }catch(error){return failure(error);}
}
export async function POST(req: NextRequest) {
  try {
    if(!trustedJsonOrigin(req)) return NextResponse.json({error:'Same-origin JSON required.'},{status:403});
    const body=await req.json();
    const result=await act({session:req.cookies.get('np_session')?.value,key:null,publicId:req.nextUrl.searchParams.get('checkout')},body,req.headers.get('idempotency-key'));
    if(['pay','refund'].includes(body.action))after(async()=>{await dispatchWebhooks();});
    return NextResponse.json(result);
  }catch(error){return failure(error);}
}
