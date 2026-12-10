"use client";
import Link from "next/link";
import Script from "next/script";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import "./workspace.css";
import Access from "./access";

declare global {
  interface Window {
    NextPay?: new (options: Record<string, unknown>) => {
      open: () => void;
      close: () => void;
    };
  }
}

type Row={id:string; kind:string; label:string; amount:number|string; status:string; related?:string; created:string};
type Workspace={id?:string;isAdmin?:boolean;name:string; rows:Row[]};
type Values=Record<string,string|number>;
const pages=["Overview","Transactions","Payment links","Invoices","Refunds","API keys","Webhooks","Settings"];
const kinds:Record<string,string>={"Transactions":"pay","Payment links":"link","Invoices":"invoice","Refunds":"refund","API keys":"key","Webhooks":"hook"};
const currency=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
const shortDate=new Intl.DateTimeFormat("en-IN",{month:"short",day:"numeric",timeZone:"Asia/Kolkata"});
const fullDate=new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"});
const money=(paise:number|string)=>currency.format(Number(paise)/100);
const date=(value:string)=>shortDate.format(new Date(value));
const titles:Record<string,string>={pay:"Create checkout",invoice:"Create invoice",link:"Create payment link",key:"Generate test key",hook:"Register webhook",settings:"Edit merchant name"};
const empty:Workspace={name:"Northstar Tools",rows:[]};
const statusFilters:Record<string,string[]>={
  Transactions:["all","captured","refunded","pending","failed"],
  "Payment links":["all","open","paid"],
  Invoices:["all","open","paid"],
  "API keys":["all","active","revoked"],
  Webhooks:["all","active","revoked"]
};

function detectMethod(labelText:string){
  const lower=labelText.toLowerCase();
  if(lower.includes("upi"))return "UPI";
  if(lower.includes("card")||lower.includes("visa")||lower.includes("mastercard")||lower.includes("rupay"))return "Cards";
  if(lower.includes("netbanking")||lower.includes("bank"))return "Netbanking";
  if(lower.includes("wallet"))return "Wallet";
  if(lower.includes("emi"))return "EMI";
  if(lower.includes("pay later")||lower.includes("simpl")||lower.includes("lazypay"))return "Pay Later";
  return "API / Other";
}

function csvCell(value:unknown){
  const text=String(value??"");
  return `"${text.replaceAll('"','""')}"`;
}

export default function Dashboard({initial,now}:{initial?:Workspace;now:number}){
  const [signedOut,setSignedOut]=useState(false);
  const [data,setData]=useState<Workspace>(initial||empty);
  const [page,setPage]=useState("Overview");
  const [modal,setModal]=useState("");
  const [inspectRow,setInspectRow]=useState<Row|null>(null);
  const [message,setMessage]=useState("");
  const [secret,setSecret]=useState("");
  const [copiedId,setCopiedId]=useState("");
  const [snippetTab,setSnippetTab]=useState<"sdk"|"curl"|"verify">("sdk");
  const [busy,setBusy]=useState(false);
  const [refreshing,setRefreshing]=useState(false);
  const [search,setSearch]=useState("");
  const [statusFilter,setStatusFilter]=useState("all");
  const [ready,setReady]=useState(true);
  const lock=useRef(false), attempt=useRef({body:"",key:""});
  const sequence=useRef(0);
  const lastFetch=useRef(now);
  const [asOf,setAsOf]=useState(now);
  const [limit,setLimit]=useState(40);

  async function refresh(manual=false){
    const version=++sequence.current;
    if(manual)setRefreshing(true);
    try{
      const res=await fetch("/api/workspace",{cache:"no-store"});
      if(version!==sequence.current)return;
      if(res.status===401){setSignedOut(true);setReady(false);return;}
      const value=await res.json();if(!res.ok)throw Error(value.error);
      if(version!==sequence.current)return;
      const timestamp=Date.now();
      lastFetch.current=timestamp;
      setAsOf(timestamp);
      setSignedOut(false);
      setData(value);setReady(true);
    }finally{
      if(manual)setRefreshing(false);
    }
  }

  useEffect(()=>{
    const reload=()=>{if(Date.now()-lastFetch.current<15000)return;void refresh().catch(e=>setMessage(e.message));};
    window.addEventListener("focus",reload);
    return ()=>window.removeEventListener("focus",reload);
  },[]);

  useEffect(()=>{
    const onKey=(e:KeyboardEvent)=>{
      if(e.key==="Escape"){
        if(modal&&!busy)setModal("");
        else if(inspectRow)setInspectRow(null);
      }
    };
    window.addEventListener("keydown",onKey);
    return ()=>window.removeEventListener("keydown",onKey);
  },[modal,busy,inspectRow]);

  async function copyText(text:string,tag:string){
    try{
      await navigator.clipboard.writeText(text);
      setCopiedId(tag);
      setTimeout(()=>setCopiedId(cur=>cur===tag?"":cur),1800);
    }catch{
      setMessage("Copy failed. Select and copy manually.");
    }
  }

  function open(kind:string){setSecret("");setMessage("");attempt.current={key:"",body:""};setModal(kind);}

  async function submit(body:Values){
    if(lock.current)return;lock.current=true;setBusy(true);setMessage("");
    const encoded=JSON.stringify(body);
    if(encoded!==attempt.current.body)attempt.current={body:encoded,key:crypto.randomUUID()};
    try{
      const isPayPopup=modal==="pay" && body.action==="link";
      const endpoint=isPayPopup?"/api/demo/checkout":"/api/workspace";
      const payload=isPayPopup?JSON.stringify({amount:body.amount,reference:body.label}):encoded;
      const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":attempt.current.key},body:payload});
      if(res.status===401){setSignedOut(true);setReady(false);return;}
      const result=await res.json();if(!res.ok)throw Error(result.error);
      if(result.secret)setSecret(result.secret);
      if(isPayPopup){
        setModal("");attempt.current={key:"",body:""};
        if(window.NextPay&&result.public_key&&result.session_token){
          new window.NextPay({
            key:result.public_key,
            order_id:result.order_id||result.id,
            session_token:result.session_token,
            name:data.name,
            description:result.label||String(body.label||"Checkout"),
            handler:()=>{
              void refresh(true);
              setMessage("Payment captured and invoice added to Invoices.");
            },
            onFailure:()=>{
              void refresh(true);
              setMessage("Payment was declined.");
            },
            onPending:()=>{
              void refresh(true);
              setMessage("Payment marked pending confirmation.");
            },
            modal:{ondismiss:()=>{void refresh(true);}}
          }).open();
          return;
        }
        location.assign("/checkout/"+result.id);return;
      }
      setModal("");setInspectRow(null);attempt.current={key:"",body:""};await refresh();
      setMessage(result.status==="failed"?"Simulation recorded as failed.":"Saved to the sandbox.");
    }catch(e){setMessage(e instanceof Error?e.message:"Request failed. Retry to continue.");}
    finally{lock.current=false;setBusy(false);}
  }

  async function deliverPending(events:Row[]){
    if(lock.current||!events.length)return;
    lock.current=true;setBusy(true);setMessage("");
    let delivered=0;
    try{
      for(const evt of events){
        const res=await fetch("/api/workspace",{
          method:"POST",
          headers:{"Content-Type":"application/json","Idempotency-Key":crypto.randomUUID()},
          body:JSON.stringify({action:"deliver",id:evt.id})
        });
        if(res.ok)delivered++;
      }
      await refresh();
      setMessage(`Processed ${delivered} of ${events.length} webhook event(s).`);
    }catch(e){setMessage(e instanceof Error?e.message:"Batch delivery interrupted.");}
    finally{lock.current=false;setBusy(false);}
  }

  function formSubmit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const values=new FormData(e.currentTarget);
    const body:Values={action:modal==="pay"?"link":modal,label:String(values.get("label")||"Sandbox buyer")};
    if(values.has("rupees"))body.amount=Math.round(Number(values.get("rupees"))*100);
    if(values.has("outcome"))body.outcome=String(values.get("outcome"));
    void submit(body);
  }

  const summary=useMemo(()=>{
    const payments=data.rows.filter(r=>r.kind==="pay");
    const gross=payments.filter(r=>r.status==="captured"||r.status==="refunded");
    const sum=(rows:Row[])=>rows.reduce((total,r)=>total+Number(r.amount),0);
    const captured=sum(gross),refunded=sum(data.rows.filter(r=>r.kind==="refund"));
    const openCheckouts=data.rows.filter(r=>(r.kind==="link"||r.kind==="invoice")&&r.status==="open").length;
    const pendingHooks=data.rows.filter(r=>r.kind==="event"&&r.status==="pending");
    // INR reports use Indian Standard Time for consistent server and browser dates.
    const reportingDay=(ms:number)=>Math.floor((ms+330*60000)/86400000);
    const today=reportingDay(asOf);
    const days=Array.from({length:7},(_,i)=>({day:shortDate.format(asOf-(6-i)*86400000),amount:0}));
    const methodCounts=new Map<string,{count:number;amount:number}>();
    for(const r of gross){
      const index=6+reportingDay(Date.parse(r.created))-today;
      if(index>=0&&index<7)days[index].amount+=Number(r.amount);
      const m=detectMethod(r.label);
      const prev=methodCounts.get(m)||{count:0,amount:0};
      methodCounts.set(m,{count:prev.count+1,amount:prev.amount+Number(r.amount)});
    }
    const methods=Array.from(methodCounts.entries()).sort((a,b)=>b[1].amount-a[1].amount);
    const maxDay=Math.max(1,...days.map(x=>x.amount));
    return {payments,gross,captured,refunded,openCheckouts,pendingHooks,days,maxDay,methods};
  },[data.rows,asOf]);

  const {payments,gross,captured,refunded,openCheckouts,pendingHooks,days,maxDay,methods}=summary;
  const invoiceRows=useMemo(()=>{
    const invoices=data.rows.filter(r=>r.kind==="invoice");
    const payById=new Map(data.rows.filter(r=>r.kind==="pay").map(p=>[p.id,p]));
    const coveredPayments=new Set<string>(),coveredCheckouts=new Set<string>();
    for(const inv of invoices){
      coveredCheckouts.add(inv.id);
      if(inv.related)coveredPayments.add(inv.related);
    }
    for(const p of payById.values()){
      if(p.related&&coveredCheckouts.has(p.related)&&(p.status==="captured"||p.status==="refunded")){
        coveredPayments.add(p.id);
      }
    }
    const normalized=invoices;
    const synthetic=data.rows
      .filter(r=>r.kind==="pay"&&(r.status==="captured"||r.status==="refunded")&&!coveredPayments.has(r.id))
      .map(p=>({id:p.id,kind:"invoice",label:p.label,amount:p.amount,status:"paid",related:p.related||p.id,created:p.created}));
    return [...normalized,...synthetic].sort((a,b)=>Date.parse(b.created)-Date.parse(a.created));
  },[data.rows]);

  const filtered=useMemo(()=>{
    const q=search.toLowerCase();
    const source=page==="Invoices"?invoiceRows:data.rows.filter(r=>r.kind===kinds[page]);
    return source.filter(r=>
      (statusFilter==="all"||r.status===statusFilter) &&
      (r.label+" "+r.id+" "+r.status).toLowerCase().includes(q)
    );
  },[data.rows,invoiceRows,page,search,statusFilter]);

  function exportCsv(rows:Row[],filename:string){
    const header=["id","kind","label","amount_inr","status","related","created"].join(",");
    const lines=rows.map(r=>[
      csvCell(r.id),
      csvCell(r.kind),
      csvCell(r.label),
      csvCell((Number(r.amount)/100).toFixed(2)),
      csvCell(r.status),
      csvCell(r.related||""),
      csvCell(r.created)
    ].join(","));
    const blob=new Blob([[header,...lines].join("\n")],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=url;a.download=filename;a.click();
    URL.revokeObjectURL(url);
  }

  const originHint=typeof window!=="undefined"?window.location.origin:"https://nextpay-theta.vercel.app";
  const snippets={
    sdk:`<script src="${originHint}/sdk/checkout.js"></script>\n<script>\n  const nextpay = new NextPay({\n    key: order.public_key,\n    order_id: order.order_id,\n    session_token: order.session_token,\n    name: "${data.name}",\n    description: "Order Payment",\n    handler: (res) => fetch("/api/verify", { method: "POST", body: JSON.stringify(res) })\n  });\n  nextpay.open();\n</script>`,
    curl:`curl -X POST ${originHint}/api/payments \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer YOUR_SECRET_KEY" \\\n  -H "Idempotency-Key: order-102" \\\n  -d '{"mode":"checkout","amount":10200,"currency":"INR","reference":"Order #102"}'`,
    verify:`curl "${originHint}/api/payments?order_id=ORDER_ID&payment_id=PAYMENT_ID" \\\n  -H "Authorization: Bearer YOUR_SECRET_KEY"`
  };

  const feedback=message&&<p role="status" className="feedback">{message}</p>;
  const fields=(kind:string)=><form onSubmit={formSubmit}>
    <label>{kind==="hook"?"Endpoint":kind==="settings"?"Merchant name":"Description"}<input name="label" required maxLength={160} defaultValue={kind==="settings"?data.name:kind==="hook"?"sandbox://inbox":""}/></label>
    {["pay","invoice","link"].includes(kind)&&<label>Amount in INR<input type="number" name="rupees" min=".01" max="100000000" step=".01" required placeholder="0.00"/></label>}
    <button className="primary full" disabled={busy}>{busy?"Saving…":kind==="pay"?"Open checkout":"Save"}</button>
  </form>;

  function table(rows:Row[],emptyAction?:{label:string;onClick:()=>void}){
    if(!rows.length)return <div className="empty-box"><p className="empty">No matching records yet.</p>{emptyAction&&<button className="textbtn" onClick={emptyAction.onClick}>{emptyAction.label}</button>}</div>;
    return <div className="table-wrap"><table><thead><tr>{["Description","Reference","Amount","Date","Status","Action"].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id}>
      <td data-label="Description">{r.label}</td>
      <td data-label="Reference"><button type="button" className="ref-btn" title="Inspect details" onClick={()=>setInspectRow(r)}><code>{r.id.slice(0,15)}…</code></button></td>
      <td data-label="Amount">{Number(r.amount)?money(r.amount):"—"}</td>
      <td data-label="Date">{date(r.created)}</td>
      <td data-label="Status"><span className={"badge "+r.status}>{r.status}</span></td>
      <td data-label="Action" className="action-cell">{["invoice","link"].includes(r.kind)?(r.id.startsWith("pay_")?<span className="row-actions">{r.related?.startsWith("link_")?<a href={"/checkout/"+r.related} target="_blank" rel="noreferrer">Open checkout</a>:<button type="button" onClick={()=>setInspectRow(r)}>Open invoice</button>}</span>:<span className="row-actions"><a href={"/checkout/"+r.id} target="_blank" rel="noreferrer">Open checkout</a><button type="button" className="muted-btn" onClick={()=>copyText(`${originHint}/checkout/${r.id}`,r.id)}>{copiedId===r.id?"Copied":"Copy checkout link"}</button></span>):r.kind==="pay"&&r.status==="captured"?<button disabled={busy} onClick={()=>submit({action:"refund",id:r.id})}>Refund {money(r.amount)}</button>:["key","hook"].includes(r.kind)&&r.status==="active"?<button disabled={busy} onClick={()=>submit({action:"revoke",id:r.id})}>Revoke</button>:r.kind==="event"&&r.status!=="delivered"?<button disabled={busy} onClick={()=>submit({action:"deliver",id:r.id})}>Deliver</button>:"—"}</td></tr>)}</tbody></table></div>;
  }

  if(signedOut)return <Access/>;
  if(!ready)return <main className="buyer"><section className="checkout" role="status">{message||"Opening NextPay…"}</section></main>;
  function navigate(name:string){setPage(name);setLimit(40);setSearch("");setStatusFilter("all");setSecret("");setMessage("");}
  const availableFilters=statusFilters[page];

  return <main className="merchant-layout"><Script src="/sdk/checkout.js" strategy="afterInteractive"/><aside><div className="brand"><img className="brandmark" src="/brand-icon.png" width={32} height={32} alt="" />nextpay</div><div className="merchant"><span className="avatar">{data.name.slice(0,2).toUpperCase()}</span><span><b>{data.name}</b><small>Merchant workspace</small></span></div><select className="section-picker" aria-label="Workspace section" value={page} onChange={e=>navigate(e.target.value)}>{pages.map(name=><option key={name}>{name}</option>)}</select><nav aria-label="Workspace">{pages.map((name,i)=><button key={name} className={page===name?"active":""} onClick={()=>navigate(name)}><span aria-hidden className="icon">{["▦","↕","⌁","▤","↩","⌘","◎","⚙"][i]}</span>{name}{name==="Webhooks"&&pendingHooks.length>0&&<span className="nav-pill">{pendingHooks.length}</span>}</button>)}</nav><div className="side-bottom sandbox"><span className="dot"/>Sandbox environment</div></aside>
  <section className="workspace"><header><div><div className="crumb">{data.name} / Merchant workspace</div><h1>{page}</h1></div><div className="head-actions"><button type="button" className="ghost" disabled={refreshing} onClick={()=>void refresh(true).catch(e=>setMessage(e.message))}>{refreshing?"Syncing…":"↻ Refresh"}</button><button type="button" className="ghost" onClick={async()=>{try{const res=await fetch("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({mode:"logout"})});if(!res.ok)throw Error();location.replace("/");}catch{setMessage("Sign-out failed. Please try again.");}}}>Sign out</button><button className="primary" disabled={!ready} onClick={()=>open("pay")}>+ Create payment</button></div></header>
  {feedback}{!ready&&<p>Loading workspace…</p>}
  {page==="Overview"?<><div className="hero"><div><p className="eyebrow">ACCOUNT ACTIVITY</p><h2>Payment overview</h2><p className="muted">INR · Sandbox payments · {openCheckouts} open checkout{openCheckouts===1?"":"s"}</p></div><div className="quick-pills"><button type="button" className="ghost" onClick={()=>open("link")}>+ Payment link</button><button type="button" className="ghost" onClick={()=>open("invoice")}>+ Invoice</button></div></div><section className="stats">{[["Net volume",money(captured-refunded)],["Successful payments",gross.length],["Success rate",payments.length?Math.round(gross.length/payments.length*100)+"%":"—"],["Average payment",money(gross.length?captured/gross.length:0)]].map(([label,value])=><article key={label}><p>{label}</p><strong>{value}</strong></article>)}</section>
  <div className="grid"><section className="card"><h3>Payment volume</h3><p className="muted">Captured amount over the last seven days</p><div className="bars">{days.map(d=><div key={d.day} title={money(d.amount)}><small>{money(d.amount)}</small><i style={{height:Math.max(2,100*d.amount/maxDay)}}/><small>{d.day}</small></div>)}</div></section><section className="card"><h3>Collection summary</h3>{[["Gross captured",money(captured)],["Refunds",money(refunded)],["Net collected",money(captured-refunded)],["Pending webhooks",String(pendingHooks.length)]].map(([label,value])=><p className="line" key={label}>{label}<b>{value}</b></p>)}<h4 className="subhead">Payment mix</h4>{methods.length?methods.map(([name,stat])=><p className="mix-row" key={name}><span>{name} <small>({stat.count})</small></span><b>{money(stat.amount)}</b></p>):<p className="muted">Capture a payment to see channel mix.</p>}</section></div><section className="card recent"><div className="card-title"><h3>Recent payments</h3><button className="textbtn" onClick={()=>navigate("Transactions")}>View transactions</button></div>{table(payments.slice(0,5),{label:"Create your first checkout →",onClick:()=>open("pay")})}</section></>
  :page==="Settings"?<section className="card recent"><h3>Merchant profile</h3><p>{data.name}</p><p className="id-row">Workspace ID · <code style={{overflowWrap:"anywhere"}}>{data.id}</code>{data.id&&<button type="button" className="muted-btn" onClick={()=>copyText(data.id!,"workspace-id")}>{copiedId==="workspace-id"?"Copied":"Copy"}</button>}</p><button className="textbtn" onClick={()=>open("settings")}>Edit merchant name</button>{data.isAdmin&&<p><Link href="/admin">Open admin portal</Link></p>}</section>
  :<section className="card recent"><div className="card-title"><h3>{page}</h3><div className="row-actions">{filtered.length>0&&<button type="button" className="ghost" onClick={()=>exportCsv(filtered,`nextpay-${page.toLowerCase().replace(/\s+/g,"-")}.csv`)}>Export CSV</button>}{["link","invoice","key","hook"].includes(kinds[page])&&<button className="primary" onClick={()=>open(kinds[page])}>{titles[kinds[page]]}</button>}</div></div>
  {page==="Refunds"&&<p className="muted">Issue a full sandbox refund from Transactions.</p>}
  {page==="API keys"&&<div className="api-guide"><div className="card-title"><p>Use <code>POST /api/orders</code> or <code>POST /api/payments</code> (<code>mode: &quot;checkout&quot;</code>) to create an order + <code>session_token</code>, open the modal popup via <code>/sdk/checkout.js</code>, and verify status server-side via <code>GET /api/payments</code>.</p><Link href="/demo" className="ghost">Try Live Popup Demo →</Link></div><div className="snippet-tabs">{([["sdk","Popup SDK"],["curl","Create Order"],["verify","Verify Order"]] as const).map(([id,label])=><button key={id} type="button" className={snippetTab===id?"pill active":"pill"} onClick={()=>setSnippetTab(id)}>{label}</button>)}<button type="button" className="muted-btn copy-snippet" onClick={()=>copyText(snippets[snippetTab],"snippet")}>{copiedId==="snippet"?"Copied":"Copy code"}</button></div><pre className="code-block"><code>{snippets[snippetTab]}</code></pre></div>}
  {secret&&<div className="key"><div className="card-title"><b>Copy your test key now</b><button type="button" className="copy" onClick={()=>copyText(secret,"secret-key")}>{copiedId==="secret-key"?"Copied!":"Copy key"}</button></div><code>{secret}</code></div>}
  <div className="toolbar"><input aria-label="Search records" placeholder="Search by description, reference or status" value={search} onChange={e=>{setSearch(e.target.value);setLimit(40);}}/>{availableFilters&&<div className="pills" role="group" aria-label="Filter by status">{availableFilters.map(st=><button key={st} type="button" className={statusFilter===st?"pill active":"pill"} onClick={()=>{setStatusFilter(st);setLimit(40);}}>{st[0].toUpperCase()+st.slice(1)}</button>)}</div>}</div>
  {table(filtered.slice(0,limit),["link","invoice","key","hook"].includes(kinds[page])?{label:`${titles[kinds[page]]} →`,onClick:()=>open(kinds[page])}:undefined)}
  {filtered.length>limit&&<button className="textbtn" onClick={()=>setLimit(n=>n+40)}>Show more records ({filtered.length-limit} remaining)</button>}
  {page==="Webhooks"&&<div className="queue-section"><div className="card-title"><div><h3>Delivery queue</h3><p className="muted">Events are sent automatically. Retry a failed delivery here.</p></div>{pendingHooks.length>0&&<button type="button" className="ghost" disabled={busy} onClick={()=>void deliverPending(pendingHooks)}>Deliver all pending ({pendingHooks.length})</button>}</div>{table(data.rows.filter(r=>r.kind==="event"))}</div>}</section>}</section>
  {modal&&<div className="modal-bg" onClick={e=>{if(e.target===e.currentTarget&&!busy)setModal("");}}><div className="checkout" role="dialog" aria-modal="true" aria-label={titles[modal]}><button className="close" aria-label="Close" disabled={busy} onClick={()=>setModal("")}>×</button><p className="eyebrow">NEXTPAY · SANDBOX</p><h2>{titles[modal]}</h2>{fields(modal)}{feedback}</div></div>}
  {inspectRow&&<div className="modal-bg" onClick={e=>{if(e.target===e.currentTarget)setInspectRow(null);}}><div className="checkout drawer" role="dialog" aria-modal="true" aria-label="Record details"><button className="close" aria-label="Close details" onClick={()=>setInspectRow(null)}>×</button><p className="eyebrow">RECORD DETAILS</p><h2>{inspectRow.label}</h2><dl className="detail-list"><dt>ID</dt><dd className="id-row"><code>{inspectRow.id}</code><button type="button" className="muted-btn" onClick={()=>copyText(inspectRow.id,"inspect-id")}>{copiedId==="inspect-id"?"Copied":"Copy"}</button></dd><dt>Type</dt><dd>{inspectRow.kind}</dd><dt>Status</dt><dd><span className={"badge "+inspectRow.status}>{inspectRow.status}</span></dd><dt>Amount</dt><dd>{Number(inspectRow.amount)?money(inspectRow.amount):"—"}</dd><dt>Created (IST)</dt><dd>{fullDate.format(new Date(inspectRow.created))}</dd>{inspectRow.related&&<><dt>Related reference</dt><dd><code>{inspectRow.related}</code></dd></>}</dl><div className="drawer-actions">{["link","invoice"].includes(inspectRow.kind)&&!inspectRow.id.startsWith("pay_")&&<><a className="primary" href={"/checkout/"+inspectRow.id} target="_blank" rel="noreferrer">Open checkout</a><button type="button" className="ghost" onClick={()=>copyText(`${originHint}/checkout/${inspectRow.id}`,inspectRow.id)}>{copiedId===inspectRow.id?"Copied link":"Copy checkout URL"}</button></>}{inspectRow.id.startsWith("pay_")&&inspectRow.related?.startsWith("link_")&&<a className="primary" href={"/checkout/"+inspectRow.related} target="_blank" rel="noreferrer">Open invoice receipt</a>}{inspectRow.kind==="pay"&&inspectRow.status==="captured"&&<button type="button" className="primary" disabled={busy} onClick={()=>submit({action:"refund",id:inspectRow.id})}>Refund {money(inspectRow.amount)}</button>}{["key","hook"].includes(inspectRow.kind)&&inspectRow.status==="active"&&<button type="button" className="primary" disabled={busy} onClick={()=>submit({action:"revoke",id:inspectRow.id})}>Revoke</button>}{inspectRow.kind==="event"&&inspectRow.status!=="delivered"&&<button type="button" className="primary" disabled={busy} onClick={()=>submit({action:"deliver",id:inspectRow.id})}>Deliver event</button>}</div></div></div>}</main>;
}
