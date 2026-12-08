"use client";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import "./workspace.css";
import Access from "./access";

type Row={id:string; kind:string; label:string; amount:number|string; status:string; related?:string; created:string};
type Workspace={id?:string;isAdmin?:boolean;name:string; rows:Row[]};
type Bill=Row & {name:string};
type Values=Record<string,string|number>;
const pages=["Overview","Transactions","Payment links","Invoices","Refunds","API keys","Webhooks","Settings"];
const kinds:Record<string,string>={"Transactions":"pay","Payment links":"link","Invoices":"invoice","Refunds":"refund","API keys":"key","Webhooks":"hook"};
const currency=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
const shortDate=new Intl.DateTimeFormat("en-IN",{month:"short",day:"numeric",timeZone:"Asia/Kolkata"});
const money=(paise:number|string)=>currency.format(Number(paise)/100);
const date=(value:string)=>shortDate.format(new Date(value));
const titles:Record<string,string>={pay:"Sandbox checkout",invoice:"Create invoice",link:"Create payment link",key:"Generate test key",hook:"Register webhook",settings:"Edit merchant name"};
const empty:Workspace={name:"Northstar Tools",rows:[]};
export default function Dashboard({initial,checkout="",initialBill,now}:{initial?:Workspace;checkout?:string;initialBill?:Bill;now:number}){
  const [signedOut,setSignedOut]=useState(false);
  const [data,setData]=useState<Workspace>(initial||empty),[page,setPage]=useState("Overview"),[modal,setModal]=useState(""),[message,setMessage]=useState(""),[secret,setSecret]=useState(""),[busy,setBusy]=useState(false),[search,setSearch]=useState(""),[ready,setReady]=useState(true);
  const [bill,setBill]=useState<Bill|undefined>(initialBill),[receipt,setReceipt]=useState<Row>();
  const lock=useRef(false), attempt=useRef({body:"",key:""});
  const sequence=useRef(0);
  const [asOf,setAsOf]=useState(now);
  const [limit,setLimit]=useState(40);
  async function refresh(publicId:string){
    const version=++sequence.current;
    const res=await fetch("/api/workspace"+(publicId?"?checkout="+encodeURIComponent(publicId):""),{cache:"no-store"});
    if(version!==sequence.current)return;
    if(res.status===401&&!publicId){setSignedOut(true);setReady(false);return;}
    const value=await res.json();if(!res.ok)throw Error(value.error);
    if(version!==sequence.current)return;
    setAsOf(Date.now());
    if(!publicId)setSignedOut(false);
    if(publicId)setBill(value);else setData(value);setReady(true);
  }
  useEffect(()=>{
    const reload=()=>{void refresh(checkout).catch(e=>setMessage(e.message));};
    window.addEventListener("focus",reload);
    return ()=>window.removeEventListener("focus",reload);
  },[checkout]);
  function open(kind:string){setSecret("");setMessage("");attempt.current={key:"",body:""};setModal(kind);}
  async function submit(body:Values){
    if(lock.current)return;lock.current=true;setBusy(true);setMessage("");
    const encoded=JSON.stringify(body);
    if(encoded!==attempt.current.body)attempt.current={body:encoded,key:crypto.randomUUID()};
    try{
      const res=await fetch("/api/workspace"+(checkout?"?checkout="+encodeURIComponent(checkout):""),{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":attempt.current.key},body:encoded});
      if(res.status===401&&!checkout){setSignedOut(true);setReady(false);return;}
      const result=await res.json();if(!res.ok)throw Error(result.error);
      if(result.secret)setSecret(result.secret);
      if(body.action==="pay")setReceipt(result);
      setModal("");attempt.current={key:"",body:""};await refresh(checkout);
      setMessage(result.status==="failed"?"Simulation recorded as failed.":"Saved to the sandbox.");
    }catch(e){setMessage(e instanceof Error?e.message:"Request failed. Retry to continue.");}
    finally{lock.current=false;setBusy(false);}
  }
  function formSubmit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const values=new FormData(e.currentTarget);
    const body:Values={action:checkout?"pay":modal,label:String(values.get("label")||"Sandbox buyer")};
    if(values.has("rupees"))body.amount=Math.round(Number(values.get("rupees"))*100);
    if(values.has("outcome"))body.outcome=String(values.get("outcome"));
    void submit(body);
  }
  const summary=useMemo(()=>{
    const payments=data.rows.filter(r=>r.kind==="pay");
    const gross=payments.filter(r=>r.status!=="failed");
    const sum=(rows:Row[])=>rows.reduce((total,r)=>total+Number(r.amount),0);
    const captured=sum(gross),refunded=sum(data.rows.filter(r=>r.kind==="refund"));
    // INR reports use Indian Standard Time for consistent server and browser dates.
    const reportingDay=(ms:number)=>Math.floor((ms+330*60000)/86400000);
    const today=reportingDay(asOf);
    const days=Array.from({length:7},(_,i)=>({day:shortDate.format(asOf-(6-i)*86400000),amount:0}));
    for(const r of gross){
      const index=6+reportingDay(Date.parse(r.created))-today;
      if(index>=0&&index<7)days[index].amount+=Number(r.amount);
    }
    return {payments,gross,captured,refunded,days};
  },[data.rows,asOf]);
  const {payments,gross,captured,refunded,days}=summary;
  const filtered=useMemo(()=>data.rows.filter(r=>r.kind===kinds[page] && (r.label+" "+r.id+" "+r.status).toLowerCase().includes(search.toLowerCase())),[data.rows,page,search]);
  const feedback=message&&<p role="status" className="feedback">{message}</p>;
  const fields=(kind:string)=><form onSubmit={formSubmit}>
    <label>{kind==="hook"?"Endpoint":kind==="settings"?"Merchant name":kind==="pay"?"Buyer reference":"Description"}<input name="label" required maxLength={160} defaultValue={kind==="settings"?data.name:kind==="hook"?"sandbox://inbox":kind==="pay"?"Sandbox buyer":""}/></label>
    {!checkout&&["pay","invoice","link"].includes(kind)&&<label>Amount in INR<input type="number" name="rupees" min=".01" max="100000000" step=".01" required placeholder="0.00"/></label>}
    {kind==="pay"&&<label>Simulation outcome<select name="outcome"><option value="capture">Successful payment</option><option value="decline">Declined payment</option></select></label>}
    <button className="primary full" disabled={busy}>{busy?"Saving…":kind==="pay"?"Simulate payment":"Save"}</button>
  </form>;
  function table(rows:Row[]){
    if(!rows.length)return <p className="empty">No matching records yet.</p>;
    return <div className="table-wrap"><table><thead><tr>{["Description","Reference","Amount","Date","Status","Action"].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id}>
      <td data-label="Description">{r.label}</td><td data-label="Reference" title={r.id}><code>{r.id.slice(0,15)}…</code></td><td data-label="Amount">{Number(r.amount)?money(r.amount):"—"}</td><td data-label="Date">{date(r.created)}</td><td data-label="Status"><span className={"badge "+r.status}>{r.status}</span></td>
      <td data-label="Action">{["invoice","link"].includes(r.kind)?<a href={"?checkout="+r.id} target="_blank" rel="noreferrer">Open checkout</a>:r.kind==="pay"&&r.status==="captured"?<button disabled={busy} onClick={()=>submit({action:"refund",id:r.id})}>Refund {money(r.amount)}</button>:["key","hook"].includes(r.kind)&&r.status==="active"?<button disabled={busy} onClick={()=>submit({action:"revoke",id:r.id})}>Revoke</button>:r.kind==="event"&&r.status!=="delivered"?<button disabled={busy} onClick={()=>submit({action:"deliver",id:r.id})}>Deliver</button>:"—"}</td></tr>)}</tbody></table></div>;
  }
  if(!checkout&&signedOut)return <Access/>;
  if(!checkout&&!ready)return <main className="buyer"><section className="checkout" role="status">{message||"Opening NextPay…"}</section></main>;
  if(checkout)return <main className="buyer"><div className="checkout"><p className="eyebrow">NEXTPAY · SANDBOX CHECKOUT</p><h1>{bill?.name||"Checkout"}</h1>{bill&&<><p>{bill.label}</p><h2>{money(bill.amount)}</h2>{bill.status==="open"?fields("pay"):<p>Payment received. This checkout is paid.</p>}</>}{feedback}</div></main>;
  function navigate(name:string){setPage(name);setLimit(40);setSearch("");setSecret("");setMessage("");}
  return <main className="merchant-layout"><aside><div className="brand"><img className="brandmark" src="/icon.png" width={32} height={32} alt="" />nextpay</div><div className="merchant"><span className="avatar">{data.name.slice(0,2).toUpperCase()}</span><span><b>{data.name}</b><small>Merchant workspace</small></span></div><select className="section-picker" aria-label="Workspace section" value={page} onChange={e=>navigate(e.target.value)}>{pages.map(name=><option key={name}>{name}</option>)}</select><nav aria-label="Workspace">{pages.map((name,i)=><button key={name} className={page===name?"active":""} onClick={()=>navigate(name)}><span aria-hidden className="icon">{["▦","↕","⌁","▤","↩","⌘","◎","⚙"][i]}</span>{name}</button>)}</nav><div className="side-bottom sandbox">Sandbox environment</div></aside>
  <section className="workspace"><header><div><div className="crumb">{data.name} / Merchant workspace</div><h1>{page}</h1></div><div><button onClick={async()=>{try{const res=await fetch("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({mode:"logout"})});if(!res.ok)throw Error();location.replace("/");}catch{setMessage("Sign-out failed. Please try again.");}}}>Sign out</button><button className="primary" disabled={!ready} onClick={()=>open("pay")}>+ Create payment</button></div></header>
  {feedback}{!ready&&<p>Loading workspace…</p>}
  {page==="Overview"?<><div className="hero"><div><p className="eyebrow">ACCOUNT ACTIVITY</p><h2>Payment overview</h2><p className="muted">INR · Sandbox payments</p></div></div><section className="stats">{[["Net volume",money(captured-refunded)],["Successful payments",gross.length],["Success rate",payments.length?Math.round(gross.length/payments.length*100)+"%":"—"],["Average payment",money(gross.length?captured/gross.length:0)]].map(([label,value])=><article key={label}><p>{label}</p><strong>{value}</strong></article>)}</section>
  <div className="grid"><section className="card"><h3>Payment volume</h3><p className="muted">Captured amount over the last seven days</p><div className="bars">{days.map(d=><div key={d.day} title={money(d.amount)}><small>{money(d.amount)}</small><i style={{height:Math.max(2,100*d.amount/Math.max(1,...days.map(x=>x.amount)))}}/><small>{d.day}</small></div>)}</div></section><section className="card"><h3>Collection summary</h3>{[["Gross captured",captured],["Refunds",refunded],["Net collected",captured-refunded]].map(([label,value])=><p className="line" key={label}>{label}<b>{money(value)}</b></p>)}</section></div><section className="card recent"><div className="card-title"><h3>Recent payments</h3><button className="textbtn" onClick={()=>setPage("Transactions")}>View transactions</button></div>{table(payments.slice(0,5))}</section></>
  :page==="Settings"?<section className="card recent"><h3>Merchant profile</h3><p>{data.name}</p><p>Workspace ID · <code style={{overflowWrap:"anywhere"}}>{data.id}</code></p><button className="textbtn" onClick={()=>open("settings")}>Edit merchant name</button>{data.isAdmin&&<p><a href="/admin">Open admin portal</a></p>}</section>
  :<section className="card recent"><div className="card-title"><h3>{page}</h3>{["link","invoice","key","hook"].includes(kinds[page])&&<button className="primary" onClick={()=>open(kinds[page])}>{titles[kinds[page]]}</button>}</div>
  {page==="Refunds"&&<p>Issue a full sandbox refund from Transactions.</p>}{page==="API keys"&&<p>Test keys can create payments through POST /api/payments.</p>}
  {secret&&<div className="key"><b>Copy your test key now</b><code>{secret}</code></div>}
  <input aria-label="Search records" placeholder="Search by description, reference or status" value={search} onChange={e=>{setSearch(e.target.value);setLimit(40);}}/>{table(filtered.slice(0,limit))}{filtered.length>limit&&<button className="textbtn" onClick={()=>setLimit(n=>n+40)}>Show more records ({filtered.length-limit} remaining)</button>}
  {page==="Webhooks"&&<><h3>Delivery queue</h3><p>Deliver events to your registered receiver. The sandbox inbox records local deliveries.</p>{table(data.rows.filter(r=>r.kind==="event"))}</>}</section>}</section>
  {(modal||receipt)&&<div className="modal-bg"><div className="checkout" role="dialog" aria-modal="true" aria-label={receipt?"Payment receipt":titles[modal]}><button className="close" aria-label="Close" disabled={busy} onClick={()=>{setModal("");setReceipt(undefined);}}>×</button><p className="eyebrow">NEXTPAY · SANDBOX</p><h2>{receipt?"Payment "+receipt.status:titles[modal]}</h2>{receipt?<><p>{money(receipt.amount)} · {receipt.label}</p><code>{receipt.id}</code><button className="primary full" onClick={()=>setReceipt(undefined)}>Done</button></>:fields(modal)}{feedback}</div></div>}</main>;
}
