import {notFound} from "next/navigation";
import {bill,Fault} from "@/lib/store.mjs";
import PaymentPortal from "./portal";

export const dynamic="force-dynamic";
export const metadata={title:"NextPay · Sandbox checkout",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default async function Checkout({params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  if(!/^(link|invoice)_[a-f0-9]{48}$/.test(id))notFound();
  let order;
  try{order=await bill(id);}
  catch(e){if(e instanceof Fault&&e.status===404)notFound();throw e;}
  return <PaymentPortal order={order}/>;
}
