import {cookies} from "next/headers";
import {redirect} from "next/navigation";
import Access from "./access";
import Dashboard from "./dashboard";
import {Fault,overview} from "@/lib/store.mjs";

export default async function Home({searchParams}:{searchParams:Promise<{checkout?:string|string[]}>}){
  const {checkout}=await searchParams;
  if(typeof checkout==="string"&&checkout)redirect("/checkout/"+encodeURIComponent(checkout));
  const session=(await cookies()).get("np_session")?.value;
  if(!checkout&&!session)return <Access/>;
  try{
    const workspace=await overview(session);
    const rows=workspace.rows.map((row: {created:string|Date})=>({...row,created:new Date(row.created).toISOString()}));
    return <Dashboard initial={{...workspace,rows}} now={Date.now()}/>;
  }catch(error){
    if(error instanceof Fault && error.status===401)return <Access/>;
    return <main className="buyer"><section className="checkout" role="alert"><h1>{checkout?"Checkout unavailable":"Workspace unavailable"}</h1><p>{error instanceof Fault?error.message:"Please refresh to try again."}</p></section></main>;
  }
}
