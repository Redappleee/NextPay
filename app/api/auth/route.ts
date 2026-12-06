import {NextRequest,NextResponse} from 'next/server';
import {authDiagnostic} from '@/lib/auth-diagnostic.mjs';
import {trustedJsonOrigin} from '@/lib/origin.mjs';
import {authenticate,Fault,signOut} from '@/lib/store.mjs';
export async function POST(req:NextRequest){
  const origin=trustedJsonOrigin(req);
  if(!origin) return NextResponse.json({error:'Same-origin JSON required.'},{status:403});
  try{
    const {mode,email,password}=await req.json();
    const res=NextResponse.json({ok:true},{headers:{'Cache-Control':'no-store'}});
    if(mode==='logout'){
      await signOut(req.cookies.get('np_session')?.value);
      res.cookies.delete('np_session');
    }else{
      const session=await authenticate(mode,email,password,req.cookies.get('np_workspace')?.value);
      res.cookies.set('np_session',session,{httpOnly:true,sameSite:'strict',secure:origin.protocol==='https:',maxAge:604800,path:'/'});
      if(mode==='register')res.cookies.delete('np_workspace');
    }
    return res;
  }catch(e){
    if(e instanceof Fault)return NextResponse.json({error:e.message},{status:e.status});
    const diagnostic=authDiagnostic(e);
    const reference=crypto.randomUUID().slice(0,8);
    console.error('NextPay authentication failure',{reference,diagnostic});
    return NextResponse.json({error:`Sign-in service unavailable. Reference: ${diagnostic}-${reference}`},{status:diagnostic==='AUTH_SERVER'?500:503});
  }
}
