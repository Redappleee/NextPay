import Link from "next/link";
import {cookies} from "next/headers";
import Access from "../access";
import {adminOverview,Fault} from "@/lib/store.mjs";
import "./portal.css";

const currency=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
type Activity={id:string;name:string;kind:string;amount:string|number;status:string;created:string|Date};
export default async function AdminPortal(){
  const session=(await cookies()).get("np_session")?.value;
  let report;
  try{report=await adminOverview(session);}
  catch(error){
    if(error instanceof Fault && error.status===401)return <Access destination="/admin"/>;
    if(error instanceof Fault && error.status===403)return <main className="ops"><section><h1>Admin access required</h1><p>Your signed-in workspace has merchant access.</p><Link href="/">Return to workspace</Link></section></main>;
    throw error;
  }
  const {totals,activity}=report;
  return <main className="ops"><div className="ops-shell"><div className="ops-nav"><b>NextPay / Admin</b><Link href="/">Merchant workspace</Link></div>
    <p className="eyebrow">SANDBOX OPERATIONS</p><h1>Platform overview</h1>
    <div className="ops-metrics">{[["Merchant accounts",totals.merchants],["Payment attempts",totals.payments],["Net collected",currency.format(Number(totals.net)/100)],["Queued webhooks",totals.pending]].map(([label,value])=><section key={label}><p>{label}</p><strong>{value}</strong></section>)}</div>
    <section className="ops-feed"><h2>Recent platform activity</h2><p>Latest 50 payments, refunds and webhook events</p>
    {activity.length?<div className="table-wrap"><table><thead><tr>{["Merchant","Activity","Amount","Status","Time (UTC)"].map(column=><th key={column}>{column}</th>)}</tr></thead>
    <tbody>{activity.map((row:Activity)=><tr key={row.id}><td data-label="Merchant">{row.name}</td><td data-label="Activity">{row.kind==="pay"?"Payment":row.kind==="event"?"Webhook":"Refund"}</td><td data-label="Amount">{row.kind==="event"?"—":currency.format(Number(row.amount)/100)}</td><td data-label="Status">{row.status}</td><td data-label="Time (UTC)">{new Date(row.created).toISOString().slice(0,16).replace("T"," ")}</td></tr>)}</tbody></table></div>:<p>Activity will appear after the first sandbox payment.</p>}</section>
  </div></main>;
}
