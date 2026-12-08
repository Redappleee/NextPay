import {cookies} from "next/headers";
import Access from "./access";
import Dashboard from "./dashboard";
import {bill,Fault,overview} from "@/lib/store.mjs";

export default async function Home({searchParams}:{searchParams:Promise<{checkout?:string|string[]}>}){
  const {checkout}=await searchParams;
  const session=(await cookies()).get("np_session")?.value;
  if(!checkout&&!session)return <Access/>;
  try{
    if(typeof checkout==="string"&&checkout){
      return <Dashboard checkout={checkout} initialBill={await bill(checkout)} now={Date.now()}/>;
    }
    const workspace=await overview(session);
    const rows=workspace.rows.map((row: {created:string|Date})=>({...row,created:new Date(row.created).toISOString()}));
    return <Dashboard initial={{...workspace,rows}} now={Date.now()}/>;
  }catch(error){
    if(error instanceof Fault && error.status===401)return <Access/>;
    return <main className="buyer"><section className="checkout" role="alert"><h1>{checkout?"Checkout unavailable":"Workspace unavailable"}</h1><p>{error instanceof Fault?error.message:"Please refresh to try again."}</p></section></main>;
  }
}
