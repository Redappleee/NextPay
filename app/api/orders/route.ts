import {act,Fault,verifyApiPayment} from '@/lib/store.mjs';

function apiKey(req:Request){
  const key=req.headers.get('authorization')?.match(/^Bearer (np_test_[a-f0-9]{48})$/)?.[1];
  if(!key)throw new Fault('Sandbox bearer key required.',401);
  return key;
}
function errorResponse(e:unknown){
  return Response.json({error:e instanceof Fault?e.message:'Order service unavailable.'},{status:e instanceof Fault?e.status:503});
}
export async function POST(req:Request){
  try{
    const key=apiKey(req);
    const origin=process.env.NEXTPAY_PUBLIC_ORIGIN || (process.env.VERCEL_URL?'https://'+process.env.VERCEL_URL:new URL(req.url).origin);
    const {amount,currency='INR',reference}=await req.json().catch(()=>{throw new Fault('JSON body required.');})||{};
    const order=await act({key,session:null,publicId:null},{action:'link',amount,currency,label:reference??'API order'},req.headers.get('idempotency-key'));
    return Response.json({order_id:order.id,status:order.status,amount:Number(order.amount),currency:'INR',reference:order.label,checkout_url:new URL('/checkout/'+order.id,origin).href},{status:201,headers:{'Cache-Control':'no-store'}});
  }catch(e){return errorResponse(e);}
}
export async function GET(req:Request){
  try{
    const result=await verifyApiPayment({key:apiKey(req),orderId:new URL(req.url).searchParams.get('order_id'),paymentId:undefined});
    return Response.json(result,{headers:{'Cache-Control':'no-store'}});
  }catch(e){return errorResponse(e);}
}
