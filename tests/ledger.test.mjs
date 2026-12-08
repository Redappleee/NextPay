import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {act,bill,authenticate,signOut,overview,adminOverview,closeDatabase} from '../lib/store.mjs';
const newWorkspace=()=>authenticate('register',randomUUID()+'@example.test','sample-password-123');
after(closeDatabase);
test('merchant authentication, session rotation and revocation',async()=>{
  const email=randomUUID()+'@example.test', password='sample-password-123';
  await assert.rejects(overview(),/sign in/);
  await assert.rejects(act({},{action:'settings',label:'Example'},'x'),/sign in/);
  const first=await authenticate('register',email,password);
  await assert.rejects(authenticate('login',email,'incorrect'),/incorrect/);
  const next=await authenticate('login',email,password);
  await assert.rejects(overview(first),/access required/);
  assert.ok((await overview(next)).name);
  await signOut(next);
  await assert.rejects(overview(next),/access required/);
});

process.env.NEXTPAY_DATA='memory://';
delete process.env.DATABASE_URL;
if(process.env.NEXTPAY_MONGO_TEST!=='isolated')delete process.env.MONGODB_URI;
const run=(session,body,retry=randomUUID())=>act({session},body,retry);
test('platform reporting requires a current allowlisted workspace session',async()=>{
  const admin=await newWorkspace(),merchant=await newWorkspace();
  process.env.NEXTPAY_ADMIN_IDS=(await overview(admin)).id;
  try{
    await assert.rejects(adminOverview(),{status:401});
    await assert.rejects(adminOverview(merchant),{status:403});
    const payment=await run(merchant,{action:'pay',amount:991});
    const report=await adminOverview(admin);
    assert.ok(report.activity.some(row=>row.id===payment.id));
    delete process.env.NEXTPAY_ADMIN_IDS;
    await assert.rejects(adminOverview(admin),{status:403});
  }finally{delete process.env.NEXTPAY_ADMIN_IDS;}
});

test('invoice checkout, one-time capture, replay, refund and webhook delivery',async()=>{
  const session=await newWorkspace();
  await run(session,{action:'hook',label:'sandbox://inbox'});
  const invoice=await run(session,{action:'invoice',label:'Design work',amount:125050});
  const buyer={publicId:invoice.id};
  const paid={action:'pay',label:'Test buyer'};
  const [a,b]=await Promise.all([act(buyer,paid,'retry-1'),act(buyer,paid,'retry-1')]);
  assert.equal(a.id,b.id);
  assert.equal(Number(a.amount),125050);
  assert.equal((await bill(invoice.id)).status,'paid');
  assert.equal((await bill(invoice.id)).paymentId,a.id);
  await assert.rejects(act(buyer,paid,'another'),/already paid/);
  await assert.rejects(act(buyer,{...paid,label:'Changed'},'retry-1'),/different details/);
  const refund=await run(session,{action:'refund',id:a.id});
  assert.equal((await bill(invoice.id)).refunded,true);
  assert.equal(Number(refund.amount),125050);
  await assert.rejects(run(session,{action:'refund',id:a.id}),/Only captured/);
  const {rows}=await overview(session);
  assert.equal(rows.filter(r=>r.kind==='pay').length,1);
  const events=rows.filter(r=>r.kind==='event');
  assert.equal(events.length,2);
  assert.equal((await run(session,{action:'deliver',id:events[0].id})).status,'delivered');
});
test('payment key scopes, revocation, validation and merchant isolation',async()=>{
  const session=await newWorkspace(),other=await newWorkspace();
  const key=await run(session,{action:'key',label:'Integration'});
  const credentials={key:key.secret};
  await assert.rejects(act(credentials,{action:'settings',label:'Other'},'x'),/Payment-only/);
  await assert.rejects(act(credentials,{action:'pay',amount:-1},'x'),/positive/);
  const payment=await act(credentials,{action:'pay',amount:1},'x');
  const hosted=await act(credentials,{action:'link',amount:10200,currency:'INR',label:'External order'},'checkout-1');
  assert.ok(hosted.id.startsWith('link_'));
  assert.equal((await bill(hosted.id)).status,'open');
  const paidHosted=await act({publicId:hosted.id},{action:'pay',label:'Sandbox UPI (sandbox@okicici)'},'checkout-pay-1');
  assert.equal(paidHosted.status,'captured');
  assert.equal((await bill(hosted.id)).status,'paid');
  await assert.rejects(run(other,{action:'refund',id:payment.id}),/Only captured/);
  assert.equal((await overview(other)).rows.length,0);
  await run(session,{action:'revoke',id:key.id});
  await assert.rejects(act(credentials,{action:'pay',amount:1},'y'),/access required/);
  assert.ok(!JSON.stringify(await overview(session)).includes(key.secret));
});
test('declined link stays payable and settings are saved',async()=>{
  const session=await newWorkspace();
  await run(session,{action:'settings',label:'Example shop'});
  const link=await run(session,{action:'link',amount:123,label:'Sample'});
  assert.equal((await bill(link.id)).name,'Example shop');
  await act({publicId:link.id},{action:'pay',outcome:'decline'},'first');
  assert.equal((await bill(link.id)).status,'open');
  await act({publicId:link.id},{action:'pay'},'second');
  assert.equal((await bill(link.id)).status,'paid');
});
