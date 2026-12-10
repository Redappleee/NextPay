"use client";
import Link from "next/link";
import {FormEvent,useState} from "react";
import "./access.css";
export default function Access({destination="/"}:{destination?: "/"|"/admin"}){
  const [register,setRegister]=useState(false),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  async function enter(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    setBusy(true);setError("");
    try{
      const res=await fetch("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({mode:register?"register":"login",email:fields.get("email"),password:fields.get("password")})});
      if(!res.ok)throw Error((await res.json()).error);
      location.replace(destination);
    }catch(e){setError(e instanceof Error?e.message:"Please try again.");setBusy(false);}
  }
  return <main className="access-layout">
    <div className="access-art"><img src="/nextpay-globe-1080.webp" srcSet="/nextpay-globe-540.webp 540w, /nextpay-globe-1080.webp 1080w" sizes="(max-width: 720px) 100vw, 52vw" width={1080} height={1350} decoding="async" alt="NextPay globe logo on an orange and midnight-blue poster" fetchPriority="high"/></div>
    <section className="access-panel" aria-labelledby="access-title"><div className="access-content">
    <p className="access-kicker">Merchant sandbox</p>
    <h1 id="access-title">{register?"Create your account":"Welcome back"}</h1>
    <p className="access-intro">{register?"Set up your NextPay merchant workspace.":"Sign in to your NextPay workspace."}</p>
    <form onSubmit={enter}>
    <label>Email address<input required type="email" name="email" autoComplete="username" placeholder="you@company.com" maxLength={254}/></label>
    <label>Password<input key={String(register)} required type="password" name="password" autoComplete={register?"new-password":"current-password"} minLength={register?12:1} maxLength={256}/></label>
    {register&&<p>Use at least 12 characters.</p>}{error&&<p role="alert">{error}</p>}
    <button className="access-submit" disabled={busy}>{busy?"Please wait…":register?"Create account":"Sign in"}</button>
  </form><p className="access-switch">{register?"Already have an account?":"New to NextPay?"} <button disabled={busy} onClick={()=>{setRegister(!register);setError("");}}>{register?"Sign in":"Create an account"}</button></p><p className="access-demo"><Link href="/demo">Try live external checkout popup demo →</Link></p></div></section></main>;
}
