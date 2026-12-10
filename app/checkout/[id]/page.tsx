import {notFound} from "next/navigation";
import {bill,Fault,validateCheckoutSession} from "@/lib/store.mjs";
import {normalizeOrigin} from "@/lib/checkout-session.mjs";
import PaymentPortal from "./portal";

export const dynamic="force-dynamic";
export const metadata={title:"NextPay · Sandbox checkout",robots:{index:false,follow:false},referrer:"no-referrer" as const};

type Search=Promise<{
  embed?:string|string[];
  qr?:string|string[];
  session_token?:string|string[];
  key?:string|string[];
  origin?:string|string[];
  nonce?:string|string[];
  name?:string|string[];
  description?:string|string[];
  prefill_name?:string|string[];
  prefill_email?:string|string[];
  prefill_contact?:string|string[];
  prefill_upi?:string|string[];
}>;

const pick=(v?:string|string[])=>typeof v==="string"?v.trim():"";

export default async function Checkout({params,searchParams}:{params:Promise<{id:string}>;searchParams:Search}){
  const {id}=await params;
  if(!/^(link|invoice)_[a-f0-9]{48}$/.test(id))notFound();
  const query=await searchParams;
  const embedded=pick(query.embed)==="1";
  const qrMode=pick(query.qr)==="1";
  const sessionToken=pick(query.session_token);
  const publicKey=pick(query.key);
  const parentOrigin=normalizeOrigin(pick(query.origin));
  const nonce=pick(query.nonce);

  let sessionError="";
  if(embedded||sessionToken||publicKey){
    try{
      await validateCheckoutSession({orderId:id,sessionToken,publicKey,origin:parentOrigin||undefined});
    }catch(e){
      if(e instanceof Fault&&e.status===404)notFound();
      sessionError=e instanceof Fault?e.message:"Checkout session expired or invalid.";
    }
  }

  let order;
  try{order=await bill(id);}
  catch(e){if(e instanceof Fault&&e.status===404)notFound();throw e;}

  return <PaymentPortal
    order={order}
    initialEmbed={embedded}
    qrMode={qrMode}
    sessionToken={sessionToken}
    publicKey={publicKey}
    parentOrigin={parentOrigin}
    sdkNonce={nonce}
    sessionError={sessionError}
    displayDescription={pick(query.description).slice(0,120)}
    prefill={{
      name:pick(query.prefill_name).slice(0,80),
      email:pick(query.prefill_email).slice(0,120),
      contact:pick(query.prefill_contact).slice(0,30),
      upi:pick(query.prefill_upi).slice(0,80)
    }}
  />;
}
