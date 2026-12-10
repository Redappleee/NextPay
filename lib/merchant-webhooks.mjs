import {createHmac} from 'node:crypto';

// Operators provision destinations per workspace. Never POST to a URL supplied
// by an order or a buyer. Keep the existing single-receiver setup compatible.
export function receiverFor(merchant,url){
  if(url==='sandbox://inbox')return {inbox:true};
  if(typeof url!=='string'||!url.startsWith('https://'))return null;
  const configured=JSON.parse(process.env.NEXTPAY_WEBHOOK_RECEIVERS||'{}');
  const receiver=configured[merchant];
  if(receiver?.url===url && typeof receiver.secret==='string' && receiver.secret)return receiver;
  if(url===process.env.NEXTPAY_WEBHOOK_URL && process.env.NEXTPAY_WEBHOOK_SECRET)return {url,secret:process.env.NEXTPAY_WEBHOOK_SECRET};
  return null;
}
export async function sendWebhook(receiver,payload,send=fetch){
  if(receiver.inbox)return true;
  const body=JSON.stringify(payload);
  const signature=createHmac('sha256',receiver.secret).update(body).digest('hex');
  try{
    const response=await send(receiver.url,{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(4000),headers:{
      'Content-Type':'application/json','X-NextPay-Event-Id':payload.id,'X-NextPay-Signature':signature
    }});
    await response.body?.cancel();
    return response.ok;
  }catch{return false;}
}
