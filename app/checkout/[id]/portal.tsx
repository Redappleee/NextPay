"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {encodeQrMatrix} from "@/lib/qr.mjs";
import "./portal.css";

type OptionId="Recommended"|"UPI"|"Cards"|"Netbanking"|"Wallet"|"EMI"|"Pay Later";
type Outcome="capture"|"decline"|"pending";
type Challenge=null|{kind:"otp";method:string}|{kind:"bank";method:string;bank:string};
type Order={id:string;name:string;label:string;kind:string;amount:string|number;status:string;paymentId?:string;refunded?:boolean};
type Prefill={name?:string;email?:string;contact?:string;upi?:string};
type Props={
  order:Order;
  initialEmbed?:boolean;
  qrMode?:boolean;
  sessionToken?:string;
  publicKey?:string;
  parentOrigin?:string;
  sdkNonce?:string;
  sessionError?:string;
  displayDescription?:string;
  prefill?:Prefill;
};

const options:{id:OptionId;title:string;badges:string[]}[]=[
  {id:"Recommended",title:"Recommended",badges:[]},
  {id:"UPI",title:"UPI",badges:["#4285f4","#5f259f","#00baf2"]},
  {id:"Cards",title:"Cards",badges:["#1a1f71","#eb001b","#097969"]},
  {id:"Netbanking",title:"Netbanking",badges:["#e65100","#1565c0","#fbc02d"]},
  {id:"Wallet",title:"Wallet",badges:["#1e88e5","#d32f2f","#2e7d32"]},
  {id:"EMI",title:"EMI",badges:["#0f766e","#1d4ed8","#b45309"]},
  {id:"Pay Later",title:"Pay Later",badges:["#7b1fa2","#c62828","#00838f"]}
];
const cardChoices=[
  {id:"visa",label:"Visa •••• 4242 · Instant Sandbox",tag:"Fast",flow:"instant" as const},
  {id:"mc",label:"Mastercard •••• 5555 · 3DS OTP",tag:"OTP",flow:"otp" as const},
  {id:"rupay",label:"RuPay •••• 8888 · Test Decline",tag:"Decline",flow:"decline" as const}
];
const bankChoices=["NextPay Demo Bank","HDFC Sandbox","ICICI Sandbox","SBI Sandbox","Axis Sandbox","Kotak Sandbox"];
const walletChoices=[
  {name:"NextPay Wallet",balance:"₹25,000.00"},
  {name:"PhonePe Sandbox",balance:"₹14,200.00"},
  {name:"Amazon Pay Sandbox",balance:"₹9,850.00"},
  {name:"Mobikwik Sandbox",balance:"₹6,400.00"}
];
const payLaterChoices=[
  {name:"Simpl Sandbox",limit:"Eligible up to ₹50,000"},
  {name:"LazyPay Sandbox",limit:"Pay in 15 days · 0% fee"},
  {name:"ICICI PayLater Sandbox",limit:"Instant sandbox credit"}
];
const upiQuickApps=[
  {name:"GPay",tag:"G",color:"#4285f4",handle:"sandbox@okaxis"},
  {name:"PhonePe",tag:"Pe",color:"#5f259f",handle:"sandbox@ybl"},
  {name:"Paytm",tag:"Pt",color:"#00baf2",handle:"sandbox@paytm"},
  {name:"BHIM",tag:"B",color:"#16a34a",handle:"sandbox@upi"}
];
const currency=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2});

function formatTimer(seconds:number){
  const mins=String(Math.floor(seconds/60)).padStart(2,"0");
  const secs=String(seconds%60).padStart(2,"0");
  return `${mins}:${secs}`;
}

export default function PaymentPortal({
  order,
  initialEmbed=false,
  qrMode=false,
  sessionToken="",
  publicKey="",
  parentOrigin="",
  sdkNonce="",
  sessionError="",
  displayDescription="",
  prefill={}
}:Props){
  const [selected,setSelected]=useState<OptionId>("Recommended");
  const [upiId,setUpiId]=useState(prefill.upi||"sandbox@okicici");
  const [vpaVerified,setVpaVerified]=useState(true);
  const [qrNonce,setQrNonce]=useState(0);
  const [qrOrigin,setQrOrigin]=useState("https://nextpay-theta.vercel.app");
  const [cardId,setCardId]=useState(cardChoices[0].id);
  const [bank,setBank]=useState(bankChoices[0]);
  const [bankQuery,setBankQuery]=useState("");
  const [wallet,setWallet]=useState(walletChoices[0].name);
  const [emiMonths,setEmiMonths]=useState<3|6|12>(3);
  const [payLater,setPayLater]=useState(payLaterChoices[0].name);
  const [payerName,setPayerName]=useState(prefill.name||"");
  const [payerContact,setPayerContact]=useState(prefill.contact||"");
  const [payerEmail,setPayerEmail]=useState(prefill.email||"");
  const [editingPayer,setEditingPayer]=useState(false);
  const [challenge,setChallenge]=useState<Challenge>(null);
  const [otpInput,setOtpInput]=useState("123456");
  const [secondsLeft,setSecondsLeft]=useState(682);
  const [stage,setStage]=useState<"select"|"processing"|"paid"|"failed"|"pending">(
    sessionError?"failed":order.status==="paid"?"paid":"select"
  );
  const [outcome,setOutcome]=useState<Outcome>("capture");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(sessionError);
  const [receipt,setReceipt]=useState(order.paymentId||"");
  const [paidVia,setPaidVia]=useState<string>("");
  const [embedded,setEmbedded]=useState(initialEmbed);
  const inFlight=useRef(false),attempt=useRef({key:"",body:""});
  const totalPaise=Number(order.amount);
  const total=currency.format(totalPaise/100);
  const qrConfirmUrl=`${qrOrigin}/checkout/${order.id}?qr=1${qrNonce?`&v=${qrNonce}`:""}`;
  const matrix=useMemo(()=>encodeQrMatrix(qrConfirmUrl),[qrConfirmUrl]);
  const customerTag=payerContact||payerEmail||payerName||upiId.trim()||"sandbox@okicici";

  const emiPlans=useMemo(()=>{
    const rupees=totalPaise/100;
    return ([
      {months:3 as const,rate:0,label:"0% p.a. No-Cost EMI"},
      {months:6 as const,rate:12,label:"12% p.a. Sandbox EMI"},
      {months:12 as const,rate:14,label:"14% p.a. Sandbox EMI"}
    ]).map(plan=>{
      const interest=rupees*(plan.rate/100)*(plan.months/12);
      const monthly=Math.max(1,Math.round(((rupees+interest)/plan.months)*100)/100);
      return {...plan,monthly:currency.format(monthly)};
    });
  },[totalPaise]);

  const filteredBanks=useMemo(()=>{
    const q=bankQuery.trim().toLowerCase();
    return q?bankChoices.filter(b=>b.toLowerCase().includes(q)):bankChoices;
  },[bankQuery]);

  function notifyHost(type:string,extra:Record<string,unknown>={}){
    const target=parentOrigin||"*";
    const payload={type,order_id:order.id,orderId:order.id,nonce:sdkNonce,...extra};
    if(window.parent&&window.parent!==window)window.parent.postMessage(payload,target);
    if(window.opener)window.opener.postMessage(payload,target);
  }

  useEffect(()=>{
    setQrOrigin(window.location.origin);
    const isEmbed=initialEmbed||new URLSearchParams(window.location.search).get("embed")==="1";
    setEmbedded(isEmbed);
    if(isEmbed)notifyHost("nextpay:ready");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);

  useEffect(()=>{
    if(qrMode||stage!=="select"||sessionError||(selected!=="Recommended"&&selected!=="UPI"))return;
    let active=true;
    const poll=async()=>{
      if(!active||inFlight.current)return;
      try{
        const res=await fetch("/api/workspace?checkout="+encodeURIComponent(order.id),{cache:"no-store"});
        if(!res.ok||!active)return;
        const latest=await res.json();
        if(latest?.status==="paid"&&latest?.paymentId&&active){
          setPaidVia("UPI QR");
          setReceipt(latest.paymentId);
          setStage("paid");
          notifyHost("nextpay:success",{
            status:"captured",
            method:"UPI QR",
            paymentId:latest.paymentId,
            nextpay_order_id:order.id,
            nextpay_payment_id:latest.paymentId,
            nextpay_signature:latest.signature||"",
            amount:totalPaise,
            currency:"INR"
          });
        }
      }catch{}
    };
    const timer=setInterval(()=>{void poll();},1800);
    return ()=>{active=false;clearInterval(timer);};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[qrMode,stage,sessionError,selected,order.id,totalPaise]);

  useEffect(()=>{
    if(stage==="paid"||sessionError)return;
    const id=setInterval(()=>setSecondsLeft(s=>s>0?s-1:0),1000);
    return ()=>clearInterval(id);
  },[stage,sessionError]);

  function verifyVpa(){
    const trimmed=upiId.trim();
    if(!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(trimmed)){
      setVpaVerified(false);
      setError("Enter a valid UPI ID (for example sandbox@okicici).");
      return false;
    }
    setError("");
    setVpaVerified(true);
    return true;
  }

  function methodSummary(overrideMethod?:string){
    if(overrideMethod)return overrideMethod;
    if(selected==="Recommended"||selected==="UPI")return `UPI (${upiId.trim()||"sandbox@okicici"})`;
    if(selected==="Cards"){
      const c=cardChoices.find(x=>x.id===cardId)||cardChoices[0];
      return `Cards (${c.label.split(" · ")[0]})`;
    }
    if(selected==="Netbanking")return `Netbanking (${bank})`;
    if(selected==="Wallet")return `Wallet (${wallet})`;
    if(selected==="EMI")return `EMI (${emiMonths} Months)`;
    return `Pay Later (${payLater})`;
  }

  function startMethodPayment(){
    setError("");
    if(selected==="Recommended"||selected==="UPI"){
      if(!verifyVpa())return;
      void executePay();
      return;
    }
    if(selected==="Cards"){
      const chosenCard=cardChoices.find(x=>x.id===cardId)||cardChoices[0];
      const summary=`Cards (${chosenCard.label.split(" · ")[0]})`;
      if(chosenCard.flow==="otp"){
        setOtpInput("123456");
        setChallenge({kind:"otp",method:summary});
        return;
      }
      if(chosenCard.flow==="decline"){
        void executePay(summary,"decline");
        return;
      }
      void executePay(summary);
      return;
    }
    if(selected==="Netbanking"){
      setChallenge({kind:"bank",method:`Netbanking (${bank})`,bank});
      return;
    }
    void executePay();
  }

  async function executePay(overrideMethod?:string,overrideOutcome?:Outcome){
    if(inFlight.current||sessionError)return;
    const chosen=methodSummary(overrideMethod);
    const effectiveOutcome=overrideOutcome||outcome;
    setChallenge(null);
    inFlight.current=true;setBusy(true);setError("");setStage("processing");
    const customerLabel=payerName?`${chosen} · ${payerName}`:chosen;
    const body=JSON.stringify({
      action:"pay",
      method:chosen,
      label:`Sandbox ${customerLabel}`.slice(0,150),
      outcome:effectiveOutcome,
      embed:embedded||undefined,
      session_token:sessionToken||undefined,
      public_key:publicKey||undefined,
      origin:parentOrigin||undefined
    });
    if(attempt.current.body!==body)attempt.current={key:crypto.randomUUID(),body};
    try{
      const response=await fetch("/api/workspace?checkout="+encodeURIComponent(order.id),{
        method:"POST",
        headers:{"Content-Type":"application/json","Idempotency-Key":attempt.current.key},
        body
      });
      const result=await response.json();
      if(!response.ok){
        if(response.status===409 && result.error==="Checkout already paid."){
          setPaidVia(chosen);setStage("paid");return;
        }
        throw Error(result.error||"Please try again.");
      }
      if(result.status==="failed"){
        attempt.current={key:"",body:""};setOutcome("capture");setPaidVia(chosen);setStage("failed");
        setError("The test payment was declined by the sandbox issuer. Choose a method to retry.");
        notifyHost("nextpay:failed",{status:"failed",method:chosen,payment_id:result.id,reason:"Payment declined in sandbox."});
        return;
      }
      if(result.status==="pending"){
        attempt.current={key:"",body:""};setOutcome("capture");setPaidVia(chosen);setReceipt(result.id);setStage("pending");
        notifyHost("nextpay:pending",{status:"pending",method:chosen,nextpay_order_id:order.id,nextpay_payment_id:result.id});
        return;
      }
      if(result.status!=="captured")throw Error("Payment status unavailable. Retry to check this payment.");
      setPaidVia(chosen);setReceipt(result.id);setStage("paid");
      notifyHost("nextpay:success",{
        status:"captured",
        method:chosen,
        paymentId:result.id,
        nextpay_order_id:order.id,
        nextpay_payment_id:result.id,
        nextpay_signature:result.signature||"",
        amount:totalPaise,
        currency:"INR"
      });
    }catch(e){
      const msg=e instanceof Error?e.message:"Connection interrupted. Retry to check this payment.";
      setError(msg);setStage("failed");
      notifyHost("nextpay:failed",{status:"failed",method:chosen,reason:msg});
    }finally{inFlight.current=false;setBusy(false);}
  }

  if(qrMode){
    return <main className="qr-mobile-shell">
      <section className="qr-mobile-card" aria-label="NextPay Demo UPI Scanner">
        <div className="qr-mobile-head">
          <div className="gw-logo-box"><img src="/brand-icon.png" alt="" width={24} height={24}/></div>
          <div>
            <strong>NextPay Demo UPI</strong>
            <small>Scan &amp; Pay · Sandbox</small>
          </div>
          <span className="gw-sandbox-pill">DEMO</span>
        </div>

        {stage==="paid"?<div className="qr-mobile-done" role="status">
          <div className="gw-check">✓</div>
          <h1>Payment Approved</h1>
          <p>Paid <b>{total}</b> to <b>{order.name}</b>. The checkout screen will update automatically.</p>
          <dl className="gw-receipt-list">
            <dt>Order</dt><dd>{order.id}</dd>
            {receipt&&<><dt>Payment</dt><dd>{receipt}</dd></>}
          </dl>
        </div>
        :stage==="processing"?<div className="qr-mobile-done" role="status">
          <div className="gw-spinner" aria-hidden="true"/>
          <h1>Authorizing UPI…</h1>
          <p>Sending {total} to {order.name}.</p>
        </div>
        :<div className="qr-mobile-body">
          <p className="qr-mobile-to">Paying <b>{order.name}</b></p>
          <strong className="qr-mobile-amount">{total}</strong>
          <p className="qr-mobile-desc">{displayDescription||order.label}</p>
          <div className="qr-mobile-bank">
            <span>From</span>
            <b>NextPay Demo Bank ···· 4421</b>
          </div>
          {error&&<p className="gw-error" role="alert">{error}</p>}
          <button type="button" className="gw-pay-btn" disabled={busy} onClick={()=>void executePay("UPI QR","capture")}>
            {busy?"Authorizing…":"Approve & Pay "+total}
          </button>
          <button type="button" className="gw-done-btn" disabled={busy} onClick={()=>void executePay("UPI QR","decline")}>
            Decline Payment
          </button>
        </div>}
      </section>
    </main>;
  }

  if(order.kind==="invoice"&&stage==="paid"&&!embedded){
    return <main className="pay-shell"><div className="pay-frame">
      <section className="pay-summary" aria-label="Order summary">
        <div className="pay-brand"><img src="/brand-icon.png" alt="" width="32" height="32"/>nextpay</div>
        <div className="pay-merchant"><p>Paying</p><h1>{order.name}</h1></div>
        <div className="pay-total"><span>Order total</span><strong>{total}</strong></div>
        <dl><dt>Invoice</dt><dd>{displayDescription||order.label}</dd></dl>
        <p className="pay-sandbox">Sandbox checkout · No money moves</p>
      </section>
      <section className="pay-flow" aria-label="Checkout">
        <div role="status"><span className="pay-check">✓</span><h2>{order.refunded?"Payment refunded":"Payment received"}</h2><p>{order.name} {order.refunded?"refunded":"received"} a simulated payment of <b>{total}</b>.</p>
          <dl><dt>Order reference</dt><dd>{order.id}</dd>{receipt&&<><dt>Payment reference</dt><dd>{receipt}</dd></>}{paidVia&&<><dt>Payment method</dt><dd>{paidVia}</dd></>}</dl>
          <button type="button" className="pay-primary" onClick={()=>window.print()}>Print receipt</button>
        </div>
      </section>
    </div></main>;
  }

  return <main className={embedded?"gw-shell embedded":"gw-shell"}>
    <div className="gw-frame">
      <aside className="gw-aside" aria-label="Order summary">
        <div className="gw-merchant-head">
          <div className="gw-logo-box"><img src="/brand-icon.png" alt="" width={28} height={28}/></div>
          <div className="gw-merchant-meta">
            <h1>{order.name}</h1>
            <span className="gw-trusted"><i aria-hidden="true">✓</i> NextPay Trusted Business</span>
          </div>
          {embedded&&<button type="button" className="gw-mobile-close" aria-label="Close checkout" onClick={()=>notifyHost("nextpay:dismiss")}>×</button>}
        </div>

        <div className="gw-summary-card">
          <p className="gw-summary-label">Price Summary</p>
          <strong className="gw-summary-total">{total}</strong>
          <p className="gw-summary-sub">{order.kind==="invoice"?"Invoice":"Order"} · {displayDescription||order.label}</p>
        </div>

        <button type="button" className="gw-payer-card" onClick={()=>setEditingPayer(v=>!v)} aria-expanded={editingPayer}>
          <span className="gw-payer-icon" aria-hidden="true">○</span>
          <span className="gw-payer-text">Using as {customerTag}</span>
          <span className="gw-chevron" aria-hidden="true">{editingPayer?"⌄":"›"}</span>
        </button>

        {editingPayer&&<div className="gw-payer-edit">
          <input aria-label="Your name" placeholder="Full name" value={payerName} onChange={e=>setPayerName(e.target.value)} maxLength={80}/>
          <input aria-label="Mobile number" placeholder="+91 98765 43210" value={payerContact} onChange={e=>setPayerContact(e.target.value)} maxLength={30}/>
          <input aria-label="Email address" type="email" placeholder="you@example.com" value={payerEmail} onChange={e=>setPayerEmail(e.target.value)} maxLength={120}/>
        </div>}

        {!editingPayer&&(payerName||payerEmail)&&(
          <p className="gw-customer-meta">
            {[payerName,payerEmail].filter(Boolean).join(" · ")}
          </p>
        )}

        <div className="gw-aside-foot">
          <svg className="gw-art" viewBox="0 0 260 120" fill="none" aria-hidden="true">
            <rect x="135" y="34" width="46" height="58" rx="6" fill="rgba(255,255,255,.16)"/>
            <path d="M148 34c0-9 20-9 20 0" stroke="rgba(255,255,255,.35)" strokeWidth="3" strokeLinecap="round"/>
            <rect x="86" y="46" width="54" height="46" rx="6" fill="rgba(255,255,255,.24)"/>
            <path d="M101 46c0-10 24-10 24 0" stroke="rgba(255,255,255,.55)" strokeWidth="3" strokeLinecap="round"/>
            <circle cx="113" cy="69" r="9" fill="rgba(255,255,255,.28)"/>
            <rect x="172" y="54" width="42" height="38" rx="5" fill="rgba(16,42,67,.22)"/>
          </svg>
          <p className="gw-secured">Secured by <b>NextPay</b> · Sandbox mode</p>
        </div>
      </aside>

      <section className="gw-main" aria-label="Checkout">
        <header className="gw-topbar">
          <h2>{stage==="paid"?"Payment Status":stage==="pending"?"Payment Pending":stage==="failed"?"Payment Attention":challenge?"Verify Payment":"Payment Options"}</h2>
          <div className="gw-top-meta">
            {stage==="select"&&<span className="gw-timer" aria-label="Session timer">◷ {formatTimer(secondsLeft)}</span>}
            <span className="gw-sandbox-pill">SANDBOX</span>
            {embedded&&<button type="button" className="gw-close-btn" aria-label="Close checkout" onClick={()=>notifyHost("nextpay:dismiss")}>×</button>}
          </div>
        </header>

        {stage==="processing"?<div className="gw-status-screen" role="status">
          <div className="gw-spinner" aria-hidden="true"/>
          <h3>Processing your payment…</h3>
          <p>Confirming {total} with NextPay sandbox gateway. Please wait.</p>
        </div>
        :stage==="paid"?<div className="gw-receipt" role="status">
          <div className="gw-check">✓</div>
          <h3>{order.refunded?"Payment refunded":"Payment successful"}</h3>
          <p>{order.name} {order.refunded?"refunded":"received"} a simulated payment of <b>{total}</b>.</p>
          {embedded&&<p className="gw-auto-return">Returning to merchant website…</p>}
          <dl className="gw-receipt-list">
            <dt>Order reference</dt><dd>{order.id}</dd>
            {receipt&&<><dt>Payment reference</dt><dd>{receipt}</dd></>}
            {paidVia&&<><dt>Payment method</dt><dd>{paidVia}</dd></>}
          </dl>
          <div className="gw-receipt-actions">
            <button type="button" className="gw-pay-btn" onClick={()=>window.print()}>Print receipt</button>
            {embedded&&<button type="button" className="gw-done-btn" onClick={()=>notifyHost("nextpay:dismiss")}>Return to store</button>}
          </div>
        </div>
        :stage==="pending"?<div className="gw-receipt" role="status">
          <div className="gw-pending-badge">◷</div>
          <h3>Payment pending confirmation</h3>
          <p>Your sandbox payment of <b>{total}</b> via {paidVia} is awaiting final confirmation.</p>
          <dl className="gw-receipt-list">
            <dt>Order reference</dt><dd>{order.id}</dd>
            {receipt&&<><dt>Attempt reference</dt><dd>{receipt}</dd></>}
          </dl>
          <div className="gw-receipt-actions">
            <button type="button" className="gw-pay-btn" onClick={()=>{setStage("select");setError("");}}>Try another method</button>
            {embedded&&<button type="button" className="gw-done-btn" onClick={()=>notifyHost("nextpay:dismiss")}>Close</button>}
          </div>
        </div>
        :stage==="failed"?<div className="gw-receipt" role="alert">
          <div className="gw-fail-badge">!</div>
          <h3>{sessionError?"Checkout session unavailable":"Payment could not be completed"}</h3>
          <p>{error||"The payment attempt failed. Please retry."}</p>
          <div className="gw-receipt-actions">
            {!sessionError&&<button type="button" className="gw-pay-btn" onClick={()=>{setStage("select");setError("");}}>Retry payment</button>}
            {embedded&&<button type="button" className="gw-done-btn" onClick={()=>notifyHost("nextpay:dismiss")}>Close</button>}
          </div>
        </div>
        :challenge?.kind==="otp"?<form className="gw-challenge" onSubmit={e=>{
          e.preventDefault();
          if(otpInput.trim()!=="123456"){setError("Enter the 6-digit sandbox OTP: 123456");return;}
          void executePay(challenge.method);
        }}>
          <div className="gw-card">
            <p className="gw-challenge-tag">3D SECURE · SANDBOX ISSUER</p>
            <h3>Enter bank OTP</h3>
            <p className="gw-challenge-copy">Confirming <b>{total}</b> on <b>{challenge.method}</b>. Use sandbox OTP <code>123456</code>.</p>
            <label className="gw-field-label" htmlFor="nextpay-otp">One-time passcode</label>
            <input id="nextpay-otp" className="gw-input" inputMode="numeric" maxLength={6} value={otpInput} onChange={e=>{setOtpInput(e.target.value);setError("");}}/>
            <div className="gw-receipt-actions">
              <button type="submit" className="gw-pay-btn" disabled={busy}>Submit OTP & Pay {total}</button>
              <button type="button" className="gw-done-btn" disabled={busy} onClick={()=>{setChallenge(null);setError("");}}>Back</button>
            </div>
            {error&&<p className="gw-error" role="alert" style={{marginTop:12}}>{error}</p>}
          </div>
        </form>
        :challenge?.kind==="bank"?<div className="gw-challenge">
          <div className="gw-card">
            <p className="gw-challenge-tag">NETBANKING GATEWAY</p>
            <h3>{challenge.bank}</h3>
            <p className="gw-challenge-copy">Authorize simulated debit of <b>{total}</b> for <b>{order.name}</b>.</p>
            <div className="gw-receipt-actions">
              <button type="button" className="gw-pay-btn" disabled={busy} onClick={()=>void executePay(challenge.method)}>Approve & Pay {total}</button>
              <button type="button" className="gw-done-btn" disabled={busy} onClick={()=>void executePay(challenge.method,"decline")}>Simulate Bank Failure</button>
            </div>
            <button type="button" className="gw-link-back" disabled={busy} onClick={()=>{setChallenge(null);setError("");}}>← Choose another option</button>
          </div>
        </div>
        :<div className="gw-body">
          <nav className="gw-methods" aria-label="Payment methods">
            {options.map(opt=><button type="button" key={opt.id} className={selected===opt.id?"gw-method active":"gw-method"} onClick={()=>{setSelected(opt.id);setError("");}}>
              <span>{opt.title}</span>
              {opt.badges.length>0&&<span className="gw-badges" aria-hidden="true">{opt.badges.map((color,idx)=><i key={idx} style={{background:color}}/>)}</span>}
            </button>)}
          </nav>

          <div className="gw-detail">
            {(selected==="Recommended"||selected==="UPI")&&<>
              <div className="gw-card">
                <div className="gw-card-head">
                  <span>UPI QR</span>
                  <div className="gw-qr-meta">
                    <span className="gw-mini-timer">◷ {formatTimer(secondsLeft)}</span>
                    <button type="button" className="gw-refresh-qr" onClick={()=>{setQrNonce(n=>n+1);setSecondsLeft(682);}}>↻ Refresh</button>
                  </div>
                </div>
                <div className="gw-qr-row">
                  <button type="button" className="gw-qr-btn-wrap" onClick={()=>void executePay("UPI QR")} disabled={busy} title="Click to simulate scanning this QR code">
                    <svg className="gw-qr" viewBox={`-4 -4 ${matrix.length+8} ${matrix.length+8}`} shapeRendering="crispEdges" role="img" aria-label="Scannable Sandbox UPI QR code">
                      <rect x="-4" y="-4" width={matrix.length+8} height={matrix.length+8} fill="#fff"/>
                      {matrix.flatMap((row,r)=>row.map((on,c)=>on?<rect key={`${r}-${c}`} x={c} y={r} width="1" height="1" fill="#111827"/>:null))}
                    </svg>
                  </button>
                  <div className="gw-qr-copy">
                    <small>SCAN WITH PHONE CAMERA OR CLICK QR</small>
                    <div className="gw-app-dots" role="group" aria-label="Choose a UPI app handle">
                      {upiQuickApps.map(app=><button key={app.name} type="button" title={`Use ${app.name} (${app.handle})`} className="gw-app-chip" style={{background:app.color}} disabled={busy} onClick={()=>{setUpiId(app.handle);setVpaVerified(true);setError("");}}>{app.tag}</button>)}
                    </div>
                    <div className="gw-qr-actions">
                      <button type="button" className="gw-qr-btn" disabled={busy} onClick={()=>void executePay("UPI QR")}>
                        {busy?"Processing…":"Simulate QR Scan & Pay"}
                      </button>
                      <a className="gw-qr-link" href={qrConfirmUrl} target="_blank" rel="noreferrer">Open scanner page ↗</a>
                    </div>
                  </div>
                </div>
              </div>

              <form className="gw-card" onSubmit={e=>{e.preventDefault();startMethodPayment();}}>
                <div className="gw-upi-head">
                  <label className="gw-field-label" htmlFor="nextpay-upi">UPI ID / Number</label>
                  {vpaVerified&&<span className="gw-verified-pill">✓ Verified VPA</span>}
                </div>
                <div className="gw-upi-row">
                  <input id="nextpay-upi" className="gw-input" value={upiId} onChange={e=>{setUpiId(e.target.value);setVpaVerified(false);setError("");}} placeholder="sandbox@okicici" maxLength={80} disabled={busy}/>
                  <button type="button" className="gw-verify-btn" disabled={busy} onClick={verifyVpa}>Verify</button>
                </div>
                <button type="submit" className="gw-pay-btn" disabled={busy}>{busy?"Verifying & Paying…":"Verify and Pay"}</button>
              </form>
            </>}

            {selected==="Cards"&&<form className="gw-card" onSubmit={e=>{e.preventDefault();startMethodPayment();}}>
              <p className="gw-field-label">Select a sandbox test card</p>
              <div className="gw-choice-list">
                {cardChoices.map(item=><label key={item.id} className={cardId===item.id?"gw-choice active":"gw-choice"}>
                  <input type="radio" name="card" checked={cardId===item.id} onChange={()=>setCardId(item.id)} disabled={busy}/>
                  <span>{item.label}</span>
                  <span className="gw-choice-tag">{item.tag}</span>
                </label>)}
              </div>
              <button type="submit" className="gw-pay-btn" disabled={busy}>{busy?"Processing…":"Pay "+total}</button>
            </form>}

            {selected==="Netbanking"&&<form className="gw-card" onSubmit={e=>{e.preventDefault();startMethodPayment();}}>
              <p className="gw-field-label">Select a sandbox bank</p>
              <input className="gw-input" aria-label="Search bank" placeholder="Search bank name…" value={bankQuery} onChange={e=>setBankQuery(e.target.value)}/>
              <div className="gw-choice-list">
                {filteredBanks.map(item=><label key={item} className={bank===item?"gw-choice active":"gw-choice"}>
                  <input type="radio" name="bank" checked={bank===item} onChange={()=>setBank(item)} disabled={busy}/>
                  <span>{item}</span>
                </label>)}
                {!filteredBanks.length&&<p className="gw-empty-note">No matching sandbox bank.</p>}
              </div>
              <button type="submit" className="gw-pay-btn" disabled={busy}>{busy?"Connecting…":"Continue to "+bank}</button>
            </form>}

            {selected==="Wallet"&&<form className="gw-card" onSubmit={e=>{e.preventDefault();startMethodPayment();}}>
              <p className="gw-field-label">Select a sandbox wallet</p>
              <div className="gw-choice-list">
                {walletChoices.map(item=><label key={item.name} className={wallet===item.name?"gw-choice active":"gw-choice"}>
                  <input type="radio" name="wallet" checked={wallet===item.name} onChange={()=>setWallet(item.name)} disabled={busy}/>
                  <span>{item.name}</span>
                  <span className="gw-choice-tag">{item.balance}</span>
                </label>)}
              </div>
              <button type="submit" className="gw-pay-btn" disabled={busy}>{busy?"Processing…":"Pay "+total}</button>
            </form>}

            {selected==="EMI"&&<form className="gw-card" onSubmit={e=>{e.preventDefault();startMethodPayment();}}>
              <p className="gw-field-label">Select a sandbox EMI tenure</p>
              <div className="gw-choice-list">
                {emiPlans.map(item=><label key={item.months} className={emiMonths===item.months?"gw-choice active":"gw-choice"}>
                  <input type="radio" name="emi" checked={emiMonths===item.months} onChange={()=>setEmiMonths(item.months)} disabled={busy}/>
                  <span>{item.months} Months · {item.monthly}/mo <small className="gw-emi-sub">({item.label})</small></span>
                </label>)}
              </div>
              <button type="submit" className="gw-pay-btn" disabled={busy}>{busy?"Processing…":"Pay with "+emiMonths+"-Month EMI"}</button>
            </form>}

            {selected==="Pay Later"&&<form className="gw-card" onSubmit={e=>{e.preventDefault();startMethodPayment();}}>
              <p className="gw-field-label">Select a sandbox pay-later provider</p>
              <div className="gw-choice-list">
                {payLaterChoices.map(item=><label key={item.name} className={payLater===item.name?"gw-choice active":"gw-choice"}>
                  <input type="radio" name="payLater" checked={payLater===item.name} onChange={()=>setPayLater(item.name)} disabled={busy}/>
                  <span>{item.name}</span>
                  <span className="gw-choice-tag">{item.limit}</span>
                </label>)}
              </div>
              <button type="submit" className="gw-pay-btn" disabled={busy}>{busy?"Processing…":"Pay "+total}</button>
            </form>}

            <details className="gw-testing">
              <summary>Sandbox testing</summary>
              <div className="gw-outcome-row">
                {(["capture","decline","pending"] as Outcome[]).map(mode=><label key={mode}>
                  <input type="radio" name="sandbox-outcome" disabled={busy} checked={outcome===mode} onChange={()=>setOutcome(mode)}/>
                  <span>{mode==="capture"?"Success":mode==="decline"?"Declined":"Pending"}</span>
                </label>)}
              </div>
            </details>

            {error&&<p className="gw-error" role="alert">{error}</p>}
          </div>
        </div>}
      </section>
    </div>
  </main>;
}
