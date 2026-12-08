"use client";
import {useRef,useState} from "react";
import "./portal.css";

type Method="UPI"|"Card"|"Netbanking";
type Order={id:string;name:string;label:string;kind:string;amount:string|number;status:string;paymentId?:string;refunded?:boolean};
const methods:{name:Method;symbol:string;instrument:string}[]=[
  {name:"UPI",symbol:"↗",instrument:"Demo UPI account"},
  {name:"Card",symbol:"▤",instrument:"Test card ending in 4242"},
  {name:"Netbanking",symbol:"▥",instrument:"NextPay Demo Bank"}
];
const currency=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
export default function PaymentPortal({order}:{order:Order}){
  const [method,setMethod]=useState<Method>("UPI"),[stage,setStage]=useState<"select"|"review"|"paid">(order.status==="paid"?"paid":"select");
  const [busy,setBusy]=useState(false),[decline,setDecline]=useState(false),[error,setError]=useState(""),[receipt,setReceipt]=useState(order.paymentId||"");
  const inFlight=useRef(false),attempt=useRef({key:"",body:""});
  const total=currency.format(Number(order.amount)/100);
  const instrument=methods.find(m=>m.name===method)!.instrument;
  async function pay(){
    if(inFlight.current)return;
    inFlight.current=true;setBusy(true);setError("");
    const body=JSON.stringify({action:"pay",method,label:"Sandbox "+method+" payment",outcome:decline?"decline":"capture"});
    if(attempt.current.body!==body)attempt.current={key:crypto.randomUUID(),body};
    try{
      const response=await fetch("/api/workspace?checkout="+encodeURIComponent(order.id),{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":attempt.current.key},body});
      const result=await response.json();
      if(!response.ok){
        if(response.status===409 && result.error==="Checkout already paid."){setStage("paid");return;}
        throw Error(result.error||"Please try again.");
      }
      if(result.status==="failed"){
        attempt.current={key:"",body:""};setDecline(false);setStage("select");setError("The test payment was declined. Choose a method to try again.");return;
      }
      if(result.status!=="captured")throw Error("Payment status unavailable. Retry to check this payment.");
      setReceipt(result.id);setStage("paid");
    }catch(e){setError(e instanceof Error?e.message:"Connection interrupted. Retry to check this payment.");}
    finally{inFlight.current=false;setBusy(false);}
  }
  return <main className="pay-shell"><div className="pay-frame">
    <section className="pay-summary" aria-label="Order summary">
      <div className="pay-brand"><img src="/icon.png" alt="" width="32" height="32"/>nextpay</div>
      <div className="pay-merchant"><p>Paying</p><h1>{order.name}</h1></div>
      <div className="pay-total"><span>Order total</span><strong>{total}</strong></div>
      <dl><dt>{order.kind==="invoice"?"Invoice":"Order"}</dt><dd>{order.label}</dd></dl>
      <p className="pay-sandbox">Sandbox checkout · No money moves</p>
    </section>
    <section className="pay-flow" aria-label="Checkout">
    {stage==="paid"?<div role="status"><span className="pay-check">✓</span><h2>{order.refunded?"Payment refunded":"Payment received"}</h2><p>{order.name} {order.refunded?"refunded":"received"} a simulated payment of <b>{total}</b>.</p>
      <dl><dt>Order reference</dt><dd>{order.id}</dd>{receipt&&<><dt>Payment reference</dt><dd>{receipt}</dd></>}{receipt&&!order.paymentId&&<><dt>Payment method</dt><dd>{method}</dd></>}</dl>
      <button className="pay-primary" onClick={()=>window.print()}>Print receipt</button></div>
    :stage==="select"?<><p className="pay-step">Step 1 of 2</p><h2>Payment method</h2>
      <fieldset><legend>Choose a sandbox payment method</legend>{methods.map(m=><label className="pay-option" key={m.name}>
        <span aria-hidden="true">{m.symbol}</span><b>{m.name}</b><input type="radio" name="method" checked={method===m.name} onChange={()=>setMethod(m.name)}/>
      </label>)}</fieldset>
      <button className="pay-primary" onClick={()=>{setError("");setStage("review");}}>Review payment</button></>
    :<><p className="pay-step">Step 2 of 2</p><h2>Confirm payment</h2><dl><dt>Pay with</dt><dd>{instrument}</dd><dt>Total due</dt><dd>{total}</dd></dl>
      <details><summary>Sandbox testing</summary><label><input type="checkbox" disabled={busy} checked={decline} onChange={e=>setDecline(e.target.checked)}/> Simulate a declined payment</label></details>
      <button className="pay-primary" disabled={busy} onClick={pay}>{busy?"Processing…":"Pay "+total}</button>
      <button className="pay-back" disabled={busy} onClick={()=>{setStage("select");setError("");}}>Change payment method</button></>}
      {error&&<p role="alert">{error}</p>}
    </section></div></main>;
}
