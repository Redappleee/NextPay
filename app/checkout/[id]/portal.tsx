"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import "./portal.css";

type OptionId="Recommended"|"UPI"|"Cards"|"Netbanking"|"Wallet"|"EMI"|"Pay Later";
type Outcome="capture"|"decline"|"pending";
type Order={id:string;name:string;label:string;kind:string;amount:string|number;status:string;paymentId?:string;refunded?:boolean};
type Prefill={name?:string;email?:string;contact?:string};
type Props={
  order:Order;
  initialEmbed?:boolean;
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
const cardChoices=["Visa •••• 4242 (Test Credit)","Mastercard •••• 5555 (Test Debit)","RuPay •••• 8888 (Sandbox Card)"];
const bankChoices=["NextPay Demo Bank","HDFC Sandbox","ICICI Sandbox","SBI Sandbox","Axis Sandbox"];
const walletChoices=["NextPay Wallet","PhonePe Sandbox","Amazon Pay Sandbox","Mobikwik Sandbox"];
const emiChoices=["3 Months · 0% No-Cost EMI (Sandbox)","6 Months · Standard EMI (Sandbox)","12 Months · Cardless EMI (Sandbox)"];
const payLaterChoices=["Simpl Sandbox","LazyPay Sandbox","ICICI PayLater Sandbox"];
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

function qrCells(seed:string){
  const size=21,grid=Array.from({length:size},()=>Array(size).fill(false));
  const finder=(r0:number,c0:number)=>{
    for(let r=0;r<7;r++)for(let c=0;c<7;c++){
      grid[r0+r][c0+c]=r===0||r===6||c===0||c===6||(r>=2&&r<=4&&c>=2&&c<=4);
    }
  };
  finder(0,0);finder(0,size-7);finder(size-7,0);
  for(let i=8;i<size-8;i++){grid[6][i]=i%2===0;grid[i][6]=i%2===0;}
  let hash=2166136261;
  for(let i=0;i<seed.length;i++){hash^=seed.charCodeAt(i);hash=Math.imul(hash,16777619);}
  for(let r=0;r<size;r++)for(let c=0;c<size;c++){
    const inFinder=(r<8&&c<8)||(r<8&&c>=size-8)||(r>=size-8&&c<8);
    if(inFinder||r===6||c===6)continue;
    hash^=r*31+c*17;hash=Math.imul(hash,16777619);
    grid[r][c]=(hash>>>28)%2===0;
  }
  return grid;
}

export default function PaymentPortal({
  order,
  initialEmbed=false,
  sessionToken="",
  publicKey="",
  parentOrigin="",
  sdkNonce="",
  sessionError="",
  displayDescription="",
  prefill={}
}:Props){
  const [selected,setSelected]=useState<OptionId>("Recommended");
  const [upiId,setUpiId]=useState("sandbox@okicici");
  const [card,setCard]=useState(cardChoices[0]);
  const [bank,setBank]=useState(bankChoices[0]);
  const [wallet,setWallet]=useState(walletChoices[0]);
  const [emi,setEmi]=useState(emiChoices[0]);
  const [payLater,setPayLater]=useState(payLaterChoices[0]);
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
  const total=currency.format(Number(order.amount)/100);
  const matrix=useMemo(()=>qrCells(order.id),[order.id]);
  const customerTag=prefill.contact||prefill.email||prefill.name||upiId.trim()||"sandbox@okicici";

  function notifyHost(type:string,extra:Record<string,unknown>={}){
    const target=parentOrigin||"*";
    const payload={type,order_id:order.id,orderId:order.id,nonce:sdkNonce,...extra};
    if(window.parent&&window.parent!==window)window.parent.postMessage(payload,target);
    if(window.opener)window.opener.postMessage(payload,target);
  }

  useEffect(()=>{
    const isEmbed=initialEmbed||new URLSearchParams(window.location.search).get("embed")==="1";
    setEmbedded(isEmbed);
    if(isEmbed)notifyHost("nextpay:ready");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);

  useEffect(()=>{
    if(stage==="paid"||sessionError)return;
    const id=setInterval(()=>setSecondsLeft(s=>s>0?s-1:0),1000);
    return ()=>clearInterval(id);
  },[stage,sessionError]);

  function methodSummary(overrideMethod?:string){
    if(overrideMethod)return overrideMethod;
    if(selected==="Recommended"||selected==="UPI")return `UPI (${upiId.trim()||"sandbox@okicici"})`;
    if(selected==="Cards")return `Cards (${card.split(" (")[0]})`;
    if(selected==="Netbanking")return `Netbanking (${bank})`;
    if(selected==="Wallet")return `Wallet (${wallet})`;
    if(selected==="EMI")return `EMI (${emi.split(" · ")[0]})`;
    return `Pay Later (${payLater})`;
  }

  async function pay(overrideMethod?:string){
    if(inFlight.current||sessionError)return;
    const chosen=methodSummary(overrideMethod);
    if((selected==="Recommended"||selected==="UPI")&&!overrideMethod){
      const trimmed=upiId.trim();
      if(!trimmed||!trimmed.includes("@")){
        setError("Enter a valid sandbox UPI ID (for example sandbox@okicici).");
        return;
      }
    }
    inFlight.current=true;setBusy(true);setError("");setStage("processing");
    const body=JSON.stringify({
      action:"pay",
      method:chosen,
      label:`Sandbox ${chosen}`,
      outcome,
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
        setError("The test payment was declined. Choose a method to retry.");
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
        amount:Number(order.amount),
        currency:"INR"
      });
    }catch(e){
      const msg=e instanceof Error?e.message:"Connection interrupted. Retry to check this payment.";
      setError(msg);setStage("failed");
      notifyHost("nextpay:failed",{status:"failed",method:chosen,reason:msg});
    }finally{inFlight.current=false;setBusy(false);}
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
        </div>

        <div className="gw-summary-card">
          <p className="gw-summary-label">Price Summary</p>
          <strong className="gw-summary-total">{total}</strong>
          <p className="gw-summary-sub">{order.kind==="invoice"?"Invoice":"Order"} · {displayDescription||order.label}</p>
        </div>

        <div className="gw-payer-card">
          <span className="gw-payer-icon" aria-hidden="true">○</span>
          <span className="gw-payer-text">Using as {customerTag}</span>
          <span className="gw-chevron" aria-hidden="true">›</span>
        </div>

        {(prefill.name||prefill.email)&&(
          <p className="gw-customer-meta">
            {[prefill.name,prefill.email].filter(Boolean).join(" · ")}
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
          <h2>{stage==="paid"?"Payment Status":stage==="pending"?"Payment Pending":stage==="failed"?"Payment Attention":"Payment Options"}</h2>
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
                  <span className="gw-mini-timer">◷ {formatTimer(secondsLeft)}</span>
                </div>
                <div className="gw-qr-row">
                  <svg className="gw-qr" viewBox="0 0 21 21" shapeRendering="crispEdges" role="img" aria-label="Sandbox UPI QR code">
                    <rect width="21" height="21" fill="#fff"/>
                    {matrix.flatMap((row,r)=>row.map((on,c)=>on?<rect key={`${r}-${c}`} x={c} y={r} width="1" height="1" fill="#111827"/>:null))}
                  </svg>
                  <div className="gw-qr-copy">
                    <small>SCAN WITH ANY APP</small>
                    <div className="gw-app-dots" role="group" aria-label="Choose a UPI app handle">
                      {upiQuickApps.map(app=><button key={app.name} type="button" title={`Use ${app.name} (${app.handle})`} className="gw-app-chip" style={{background:app.color}} disabled={busy} onClick={()=>{setUpiId(app.handle);setError("");}}>{app.tag}</button>)}
                    </div>
                    <button type="button" className="gw-qr-btn" disabled={busy} onClick={()=>pay("UPI QR")}>
                      {busy?"Processing…":"Simulate QR Scan & Pay"}
                    </button>
                  </div>
                </div>
              </div>

              <form className="gw-card" onSubmit={e=>{e.preventDefault();void pay();}}>
                <label className="gw-field-label" htmlFor="nextpay-upi">UPI ID / Number</label>
                <input id="nextpay-upi" className="gw-input" value={upiId} onChange={e=>setUpiId(e.target.value)} placeholder="sandbox@okicici" maxLength={80} disabled={busy}/>
                <button type="submit" className="gw-pay-btn" disabled={busy}>{busy?"Verifying & Paying…":"Verify and Pay"}</button>
              </form>
            </>}

            {selected==="Cards"&&<form className="gw-card" onSubmit={e=>{e.preventDefault();void pay();}}>
              <p className="gw-field-label">Select a sandbox test card</p>
              <div className="gw-choice-list">
                {cardChoices.map(item=><label key={item} className={card===item?"gw-choice active":"gw-choice"}>
                  <input type="radio" name="card" checked={card===item} onChange={()=>setCard(item)} disabled={busy}/>
                  <span>{item}</span>
                </label>)}
              </div>
              <button type="submit" className="gw-pay-btn" disabled={busy}>{busy?"Processing…":"Pay "+total}</button>
            </form>}

            {selected==="Netbanking"&&<form className="gw-card" onSubmit={e=>{e.preventDefault();void pay();}}>
              <p className="gw-field-label">Select a sandbox bank</p>
              <div className="gw-choice-list">
                {bankChoices.map(item=><label key={item} className={bank===item?"gw-choice active":"gw-choice"}>
                  <input type="radio" name="bank" checked={bank===item} onChange={()=>setBank(item)} disabled={busy}/>
                  <span>{item}</span>
                </label>)}
              </div>
              <button type="submit" className="gw-pay-btn" disabled={busy}>{busy?"Processing…":"Pay "+total}</button>
            </form>}

            {selected==="Wallet"&&<form className="gw-card" onSubmit={e=>{e.preventDefault();void pay();}}>
              <p className="gw-field-label">Select a sandbox wallet</p>
              <div className="gw-choice-list">
                {walletChoices.map(item=><label key={item} className={wallet===item?"gw-choice active":"gw-choice"}>
                  <input type="radio" name="wallet" checked={wallet===item} onChange={()=>setWallet(item)} disabled={busy}/>
                  <span>{item}</span>
                </label>)}
              </div>
              <button type="submit" className="gw-pay-btn" disabled={busy}>{busy?"Processing…":"Pay "+total}</button>
            </form>}

            {selected==="EMI"&&<form className="gw-card" onSubmit={e=>{e.preventDefault();void pay();}}>
              <p className="gw-field-label">Select a sandbox EMI plan</p>
              <div className="gw-choice-list">
                {emiChoices.map(item=><label key={item} className={emi===item?"gw-choice active":"gw-choice"}>
                  <input type="radio" name="emi" checked={emi===item} onChange={()=>setEmi(item)} disabled={busy}/>
                  <span>{item}</span>
                </label>)}
              </div>
              <button type="submit" className="gw-pay-btn" disabled={busy}>{busy?"Processing…":"Pay "+total}</button>
            </form>}

            {selected==="Pay Later"&&<form className="gw-card" onSubmit={e=>{e.preventDefault();void pay();}}>
              <p className="gw-field-label">Select a sandbox pay-later provider</p>
              <div className="gw-choice-list">
                {payLaterChoices.map(item=><label key={item} className={payLater===item?"gw-choice active":"gw-choice"}>
                  <input type="radio" name="payLater" checked={payLater===item} onChange={()=>setPayLater(item)} disabled={busy}/>
                  <span>{item}</span>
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
