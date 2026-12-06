import { act, Fault } from '@/lib/store.mjs';
export async function POST(req: Request) {
  const key=req.headers.get('authorization')?.match(/^Bearer (np_test_[a-f0-9]{48})$/)?.[1];
  if(!key) return Response.json({error:'Sandbox bearer key required.'},{status:401});
  try {
    const {amount,currency,reference}=await req.json();
    return Response.json(await act({key,session:null,publicId:null},{action:'pay',amount,currency:currency||'INR',reference:reference||'API payment'},req.headers.get('idempotency-key')),{status:201});
  }catch(e){return Response.json({error:e instanceof Fault?e.message:'Invalid payment request.'},{status:e instanceof Fault?e.status:400});}
}
