import {queries} from './sql-queries.mjs';
import {connectMongo} from './mongo.mjs';
import {createCheckoutToken,createPaymentSignature,verifyCheckoutToken} from './checkout-session.mjs';
import { randomBytes, createHash } from 'node:crypto';
import {receiverFor,sendWebhook} from './merchant-webhooks.mjs';
import { mkdir } from 'node:fs/promises';
import { scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
const token = () => randomBytes(24).toString('hex');
const hash = value => createHash('sha256').update(value).digest('hex');
export class Fault extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const schema = `
CREATE TABLE IF NOT EXISTS np_merchants(id text primary key, session_hash text unique not null, name text not null);
CREATE TABLE IF NOT EXISTS np_records(id text primary key, merchant text not null references np_merchants(id), kind text not null, label text not null, amount bigint not null default 0, status text not null, related text, secret_hash text, created timestamptz not null default now());
CREATE INDEX IF NOT EXISTS np_owner ON np_records(merchant,kind);
ALTER TABLE np_records ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE np_records ADD COLUMN IF NOT EXISTS next_run timestamptz;
ALTER TABLE np_records ADD COLUMN IF NOT EXISTS lease text;
CREATE INDEX IF NOT EXISTS np_hook_queue ON np_records(kind,status,next_run);
CREATE TABLE IF NOT EXISTS np_ledger(operation text primary key references np_records(id), debit text not null, credit text not null, amount bigint not null check(amount>0), check(debit<>credit));
CREATE TABLE IF NOT EXISTS np_retries(merchant text not null, key text not null, fingerprint text not null, result jsonb not null, primary key(merchant,key));`;
async function connect() {
  if(process.env.MONGODB_URI) return connectMongo(process.env.MONGODB_URI);
  if(process.env.VERCEL==='1' && !process.env.DATABASE_URL) {
    throw Object.assign(new Error('Hosted database configuration is missing.'),{code:'NEXTPAY_DB_CONFIG'});
  }
  let run,close;
  if (process.env.DATABASE_URL) {
    const {default:pg}=await import('pg');
    const pool = new pg.Pool({connectionString:process.env.DATABASE_URL});
    close=()=>pool.end();
    await pool.query(schema);
    run = async fn => {
      const c = await pool.connect();
      try { await c.query('BEGIN'); const result = await fn(c); await c.query('COMMIT'); return result; }
      catch(e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
    };
  } else {
    const {PGlite}=await import('@electric-sql/pglite');
    const path = process.env.NEXTPAY_DATA || '.nextpay';
    if(path !== 'memory://') await mkdir(path,{recursive:true});
    const db = new PGlite(path);
    close=()=>db.close();
    await db.exec(schema);
    run = fn => db.transaction(fn);
  }
  return {run: fn=>run(client=>fn({query:(name,args)=>client.query(queries[name]||name,args)})),close};
}
async function database(){
  globalThis.nextPayDatabase ??= connect().catch(error=>{delete globalThis.nextPayDatabase;throw error;});
  return globalThis.nextPayDatabase;
}
async function transaction(fn) {
  const db=await database();
  return typeof db==='function'?db(fn):db.run(fn);
}
async function read(fn) {
  const db=await database();
  return typeof db==='function'?db(fn):(db.read?db.read(fn):db.run(fn));
}
export async function closeDatabase() {
  if(globalThis.nextPayDatabase) await (await globalThis.nextPayDatabase).close();
  delete globalThis.nextPayDatabase;
  authReady=undefined;
}
const one = async (c,sql,args) => (await c.query(sql,args)).rows[0];
function label(value) {
  if(typeof value !== 'string' || !value.trim() || value.length>160) throw new Fault('Enter a label of 1–160 characters.');
  return value.trim();
}
function amount(value) {
  if(!Number.isSafeInteger(value)||value<1||value>10000000000) throw new Fault('Enter a positive INR amount up to ₹10 crore.');
  return value;
}
async function record(c,merchant,kind,title,amt,status,related=null,digest=null) {
  return one(c,'createRecord',
    [kind+'_'+token(),merchant,kind,title,amt,status,related,digest]);
}
const accountsSchema = `create table if not exists np_accounts(
  email text primary key, merchant text unique not null references np_merchants(id),
  salt text not null, verifier text not null, expires timestamptz not null);
  create table if not exists np_login_limits(email_hash text primary key, attempts int not null, until_at timestamptz not null)`;
let authReady;
async function prepareAccounts() {
  if(process.env.MONGODB_URI) return;
  authReady ??= transaction(async c=>{
    for(const sql of accountsSchema.split(';')) await c.query(sql);
  }).catch(e=>{authReady=undefined;throw e;});
  await authReady;
}
export async function authenticate(mode,email,password,legacySession) {
  if(!['register','login'].includes(mode)||typeof email!=='string'||typeof password!=='string') throw new Fault('Enter your email and password.');
  email=email.trim().toLowerCase();
  if(email.length>254||!/^\S+@\S+\.\S+$/.test(email)||password.length>256||!password.length) throw new Fault('Enter a valid email and password.');
  if(mode==='register' && password.length<12) throw new Fault('Use at least 12 characters for your password.');
  await prepareAccounts();
  const limit=await read(c=>one(c,'countAttempt',[hash(email)]));
  if(limit.attempts>12) throw new Fault('Too many attempts. Try again in ten minutes.',429);
  const account=await read(c=>one(c,'findAccount',[email]));
  const salt=mode==='register'?token():(account?.salt||'nextpay-unknown-account');
  const derived=await derive(password,salt,64);
  if(mode==='login' && (!account || !timingSafeEqual(Buffer.from(account.verifier,'hex'),derived))) throw new Fault('Email or password is incorrect.',401);
  const session=token();
  await transaction(async c=>{
    let merchant=account?.merchant;
    if(mode==='register'){
      if(account) throw new Fault('Unable to register with these details.',409);
      const legacy=legacySession && await one(c,'legacyWorkspace',[hash(legacySession)]);
      merchant=legacy?.id || token();
      if(!legacy) await c.query('createMerchant',[merchant,hash(session),'Northstar Tools']);
      const registered=await one(c,'createAccount',[email,merchant,salt,derived.toString('hex')]);
      if(!registered) throw new Fault('Unable to register with these details.',409);
    }
    await c.query('rotateSession',[hash(session),merchant]);
    await c.query('extendSession',[merchant]);
    await c.query('clearAttempts',[hash(email)]);
  });
  return session;
}
export async function signOut(session) {
  await read(c=>c.query('revokeSession',[hash(token()),hash(session||'')]));
}
async function owner(c,session,key) {
  const row=key ? await one(c,'keyOwner',[hash(key)]) : await one(c,'sessionOwner',[hash(session||'')]);
  if(!row) throw new Fault('Workspace access required.',401);
  return row.id;
}
function isAdmin(id) {
  return (process.env.NEXTPAY_ADMIN_IDS || '').split(',').some(value=>value.trim()===id);
}
export async function adminOverview(session) {
  if(!session) throw new Fault('Please sign in.',401);
  await prepareAccounts();
  return read(async c=>{
    const id=await owner(c,session);
    if(!isAdmin(id)) throw new Fault('Administrator access required.',403);
    const totals=await one(c,'totals',[]);
    const activity=await c.query('activity');
    return {totals,activity:activity.rows};
  });
}
export async function overview(session) {
  if(!session) throw new Fault('Please sign in.',401);
  await prepareAccounts();
  return read(async c=>{
    const merchant=await one(c,'sessionOwner',[hash(session)]);
    if(!merchant)throw new Fault('Workspace access required.',401);
    return {id:merchant.id,isAdmin:isAdmin(merchant.id),name:merchant.name,rows:(await c.query('records',[merchant.id])).rows};
  });
}
export async function validateCheckoutSession({orderId,sessionToken,publicKey,origin}){
  await prepareAccounts();
  const check=verifyCheckoutToken(sessionToken,{orderId,publicKey,origin});
  if(!check.ok)throw new Fault(check.error,401);
  return read(async c=>{
    const [order,keyRow]=await Promise.all([
      one(c,'orderDetails',[orderId]),
      one(c,'activeKey',[check.payload.merchant,check.payload.key_id])
    ]);
    if(!order||order.merchant!==check.payload.merchant)throw new Fault('Checkout unavailable.',404);
    if(!keyRow)throw new Fault('Merchant checkout key has been revoked.',401);
    return check.payload;
  });
}
export async function createApiOrder({key,amount:amt,currency,reference,allowedOrigin},retry){
  if(!key)throw new Fault('Sandbox bearer key required.',401);
  await prepareAccounts();
  const keyRow=await read(c=>one(c,'keyOwner',[hash(key)]));
  if(!keyRow)throw new Fault('Workspace access required.',401);
  const keyId=keyRow.keyId||keyRow.key_id;
  const link=await act({key,session:null,publicId:null},{action:'link',amount:amt,currency:currency||'INR',label:reference||'API checkout'},retry);
  const session=createCheckoutToken({orderId:link.id,merchantId:keyRow.id,keyId,amount:Number(link.amount),allowedOrigin});
  return {...link,order_id:link.id,currency:'INR',public_key:session.publicKey,session_token:session.token,expires_at:session.expiresAt};
}
export async function verifyApiPayment({key,orderId,paymentId}){
  if(!key)throw new Fault('Sandbox bearer key required.',401);
  if(!orderId||typeof orderId!=='string')throw new Fault('order_id is required.');
  await prepareAccounts();
  return read(async c=>{
    const keyRow=await one(c,'keyOwner',[hash(key)]);
    if(!keyRow)throw new Fault('Workspace access required.',401);
    const order=await one(c,'orderDetails',[orderId]);
    if(!order||order.merchant!==keyRow.id)throw new Fault('Order not found.',404);
    const payment=await one(c,'latestPayment',[orderId]);
    if(paymentId&&(!payment||payment.id!==paymentId))throw new Fault('Payment not found for this order.',404);
    const verified=order.status==='paid'&&payment?.status==='captured';
    const signature=payment?createPaymentSignature(order.id,payment.id,Number(order.amount),payment.status):null;
    return {
      verified,
      order_id:order.id,
      status:order.status,
      amount:Number(order.amount),
      currency:'INR',
      reference:order.label,
      payment_id:payment?.id||null,
      payment_status:payment?.status||null,
      method:payment?.label||null,
      signature,
      created:payment?.created||order.created
    };
  });
}
async function ensureDemoMerchant(){
  await prepareAccounts();
  const demoEmail='demo-store@nextpay.sandbox';
  let account=await read(c=>one(c,'findAccount',[demoEmail]));
  if(!account){
    try{
      await authenticate('register',demoEmail,'nextpay-demo-store-sandbox-2026');
    }catch{}
    account=await read(c=>one(c,'findAccount',[demoEmail]));
  }
  if(!account)throw new Fault('Demo storefront unavailable.',503);
  return account.merchant;
}
export async function demoSessionInfo(session){
  if(!session)return {signedIn:false,merchantName:null};
  await prepareAccounts();
  const row=await read(c=>one(c,'sessionOwner',[hash(session)]));
  return row?{signedIn:true,merchantName:row.name}:{signedIn:false,merchantName:null};
}
export async function createDemoOrder({session,apiKey,amount:amt,reference,allowedOrigin},retry){
  if(apiKey)return createApiOrder({key:apiKey,amount:amt,currency:'INR',reference,allowedOrigin},retry);
  await prepareAccounts();
  let merchantId;
  if(session){
    const row=await read(c=>one(c,'sessionOwner',[hash(session)]));
    if(row)merchantId=row.id;
  }
  const hasSession=Boolean(merchantId);
  if(!merchantId)merchantId=await ensureDemoMerchant();
  let keyRow=await read(c=>one(c,'anyActiveKey',[merchantId]));
  if(!keyRow){
    const secret='np_test_'+token();
    keyRow=await transaction(c=>record(c,merchantId,'key','Demo Storefront Key',0,'active',null,hash(secret)));
  }
  const link=hasSession
    ? await act({session,key:null,publicId:null},{action:'link',amount:amt,currency:'INR',label:reference||'Checkout Order'},retry)
    : await transaction(async c=>{
        await c.query('lockMerchant',[merchantId]);
        const total=amount(amt);
        return record(c,merchantId,'link',label(reference||'Demo Store Order'),total,'open');
      });
  const tok=createCheckoutToken({orderId:link.id,merchantId,keyId:keyRow.id,amount:Number(link.amount),allowedOrigin});
  return {...link,order_id:link.id,currency:'INR',public_key:tok.publicKey,session_token:tok.token,expires_at:tok.expiresAt};
}
export async function verifyDemoOrder({orderId,paymentId}){
  if(!orderId||typeof orderId!=='string'||!/^(link|invoice)_[a-f0-9]{48}$/.test(orderId))throw new Fault('Valid order_id is required.');
  await prepareAccounts();
  return read(async c=>{
    const order=await one(c,'orderDetails',[orderId]);
    if(!order)throw new Fault('Order not found.',404);
    const payment=await one(c,'latestPayment',[orderId]);
    if(paymentId&&(!payment||payment.id!==paymentId))throw new Fault('Payment not found for this order.',404);
    const verified=order.status==='paid'&&payment?.status==='captured';
    const signature=payment?createPaymentSignature(order.id,payment.id,Number(order.amount),payment.status):null;
    return {
      verified,
      order_id:order.id,
      status:order.status,
      amount:Number(order.amount),
      currency:'INR',
      reference:order.label,
      payment_id:payment?.id||null,
      payment_status:payment?.status||null,
      method:payment?.label||null,
      signature,
      created:payment?.created||order.created
    };
  });
}
export async function bill(id) {
  return read(async c=>{
    const row=await one(c,'publicBill',[id]);
    if(!row) throw new Fault('Checkout unavailable.',404);
    const {related,...publicRow}=row;
    if(row.status==='paid'){
      const payment=await one(c,'checkoutReceipt',[id,related||'']);
      if(payment){
        const signature=payment.status==='captured'?createPaymentSignature(id,payment.id,Number(row.amount),payment.status):undefined;
        return {...publicRow,paymentId:payment.id,refunded:payment.status==='refunded',signature};
      }
    }
    return publicRow;
  });
}
async function emit(c,merchant,event,id) {
  const hooks=(await c.query('activeHooks',[merchant])).rows;
  for(const hook of hooks) await record(c,merchant,'event',event,0,'pending',hook.id+'|'+id);
}
async function dispatchEvent(merchant,id,manual=false,send=fetch){
  const lease=token(),now=new Date(),until=new Date(now.getTime()+60000);
  const job=await transaction(async c=>{
    const event=await one(c,'claimEvent',[merchant,id,lease,until,now,manual]);
    if(!event)return null;
    const [hookId,objectId]=event.related.split('|');
    const hook=await one(c,'endpoint',[hookId]);
    const object=await one(c,'eventObject',[merchant,objectId]);
    if(!hook||!object)return {event};
    const payment=object.kind==='refund'?await one(c,'eventObject',[merchant,object.related]):object;
    return {event,receiver:receiverFor(merchant,hook.label),payload:{
      id:event.id,type:event.label,objectId,sandbox:true,merchant_id:merchant,order_id:payment?.related||null,
      payment_id:payment?.id||null,amount:Number(object.amount),currency:'INR',created:event.created
    }};
  });
  if(!job){
    if(manual)throw new Fault('Event unavailable or already being delivered.',409);
    return null;
  }
  const success=job.receiver&&job.payload&&await sendWebhook(job.receiver,job.payload,send);
  const tries=Number(job.event.attempts);
  const status=success?'delivered':!job.receiver||tries>=8?'exhausted':'failed';
  const next=new Date(Date.now()+Math.min(3600000,60000*2**Math.min(tries-1,6)));
  return transaction(c=>one(c,'finishEvent',[status,next,id,lease]));
}
export async function dispatchWebhooks(send=fetch){
  const jobs=await read(async c=>(await c.query('dueEvents',[new Date()])).rows);
  const outcomes=[];
  for(let i=0;i<jobs.length;i+=4){
    outcomes.push(...await Promise.all(jobs.slice(i,i+4).map(j=>dispatchEvent(j.merchant,j.id,false,send))));
  }
  return {processed:outcomes.filter(Boolean).length};
}
export async function act({session,key,publicId},body,retry) {
  if(!session&&!key&&!publicId) throw new Fault('Please sign in.',401);
  await prepareAccounts();
  if(!body || typeof body!=='object' || !retry || retry.length>128) throw new Fault('A request body and Idempotency-Key are required.');
  if(key && !['pay','link'].includes(body.action)) throw new Fault('Payment-only key.',403);
  if(['deliver','revoke','refund'].includes(body.action) && typeof body.id!=='string') throw new Fault('A record ID is required.');
  if(body.action==='deliver'&&!publicId){
    const merchant=await read(c=>owner(c,session,key));
    return dispatchEvent(merchant,body.id,true);
  }
  if(publicId && body.action==='pay' && (body.session_token||body.public_key||body.embed)){
    await validateCheckoutSession({orderId:publicId,sessionToken:body.session_token,publicKey:body.public_key,origin:body.origin});
  }
  return transaction(async c=>{
    let source;
    if(publicId) {
      if(body.action!=='pay') throw new Fault('Checkout only.',403);
      source=await one(c,'checkout',[publicId]);
      if(!source) throw new Fault('Checkout unavailable.',404);
    }
    const merchant=source?.merchant || await owner(c,session,key);
    await c.query('lockMerchant',[merchant]);
    const fingerprint=hash(JSON.stringify([publicId||'',key?'api':session?'merchant':'checkout',Object.entries(body).sort()]));
    const prior=await one(c,'replay',[merchant,retry]);
    if(prior){if(prior.fingerprint!==fingerprint) throw new Fault('Request key already used for different details.',409);return prior.result;}
    let result,secret;
    switch(body.action){
      case 'pay': {
        if(source && source.status!=='open') throw new Fault('Checkout already paid.',409);
        if(body.currency && body.currency!=='INR') throw new Fault('INR only.');
        const total=amount(source?Number(source.amount):body.amount);
        const outcome=body.outcome==='decline'?'failed':body.outcome==='pending'?'pending':'captured';
        result=await record(c,merchant,'pay',label(body.label||body.reference||'Sandbox buyer'),total,outcome,publicId);
        if(outcome==='captured'){
          await c.query('captureEntry',[result.id,total]);
          if(source) await c.query('markPaid',[source.id]);
          if(source?.kind!=='invoice'){
            await record(c,merchant,'invoice',source?.label||result.label,total,'paid',result.id);
          }
        }
        await emit(c,merchant,'payment.'+result.status,result.id);
        if(source && outcome==='captured'){
          result={...result,order_id:source.id,signature:createPaymentSignature(source.id,result.id,total,result.status)};
        }
        break;
      }
      case 'refund': {
        const pay=await one(c,'refundable',[merchant,body.id]);
        if(!pay) throw new Fault('Only captured payments can be refunded.',409);
        result=await record(c,merchant,'refund',pay.label,pay.amount,'refunded',pay.id);
        await c.query('markRefunded',[pay.id]);
        await c.query('refundEntry',[result.id,pay.amount]);
        await emit(c,merchant,'refund.completed',result.id);break;
      }
      case 'invoice': case 'link':
        if(body.currency && body.currency!=='INR') throw new Fault('INR only.');
        result=await record(c,merchant,body.action,label(body.label),amount(body.amount),'open');break;
      case 'key':
        secret='np_test_'+token();result=await record(c,merchant,'key',label(body.label),0,'active',null,hash(secret));break;
      case 'revoke':
        result=await one(c,'revoke',[merchant,body.id]);
        if(!result) throw new Fault('Active resource unavailable.',404);break;
      case 'settings':
        result=await one(c,'rename',[label(body.label),merchant]);break;
      case 'hook': {
        const endpoint=label(body.label);
        if(!receiverFor(merchant,endpoint))throw new Fault('Use sandbox://inbox or your configured HTTPS receiver.');
        result=await record(c,merchant,'hook',endpoint,0,'active');break;
      }
      default:throw new Fault('Unknown action.');
    }
    await c.query('saveReplay',[merchant,retry,fingerprint,JSON.stringify(result)]);
    return secret?{...result,secret}:result;
  });
}
