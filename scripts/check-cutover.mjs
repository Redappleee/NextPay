import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {MongoMemoryReplSet} from 'mongodb-memory-server-core';
import {authenticate,act,overview,closeDatabase} from '../lib/store.mjs';

const directory=await mkdtemp(join(tmpdir(),'nextpay-cutover-'));
process.env.NEXTPAY_DATA=directory;
delete process.env.DATABASE_URL;
delete process.env.MONGODB_URI;
const email='cutover@example.test',password='example-password-for-test';
let replica;
try {
  const session=await authenticate('register',email,password);
  const payment=await act({session},{action:'pay',label:'Migration check',amount:123},'same-request');
  const workspace=await overview(session);
  await closeDatabase();
  replica=await MongoMemoryReplSet.create({replSet:{count:1},binary:{version:'8.0.16'}});
  const env={...process.env,MONGODB_URI:replica.getUri('cutover_test'),MONGODB_DB:'cutover_test'};
  await promisify(execFile)(process.execPath,['scripts/migrate-mongo.mjs'],{env});
  await assert.rejects(promisify(execFile)(process.execPath,['scripts/migrate-mongo.mjs'],{env}),/empty NextPay collections/);
  for(const publicOrigin of ['', 'https://sandbox.example.test']){
    const base='http://127.0.0.1:3197';
    const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3197'],{env:{...env,NEXTPAY_PUBLIC_ORIGIN:publicOrigin},stdio:['ignore','pipe','pipe']});
    const stopped=once(server,'exit');
    try{
      for(let i=0;i<100;i++){
        if(server.exitCode!==null) throw Error('Test server failed to start.');
        try{if((await fetch(base)).ok)break;}catch{}
        await new Promise(r=>setTimeout(r,100));
      }
      const origin=publicOrigin||base;
      const headers={'content-type':'application/json',origin};
      const login=await fetch(base+'/api/auth',{method:'POST',headers,body:JSON.stringify({mode:'login',email,password})});
      assert.equal(login.status,200);
      const cookie=login.headers.get('set-cookie');
      assert.equal(/; secure/i.test(cookie),Boolean(publicOrigin));
      headers.cookie=cookie.split(';')[0];
      const state=await (await fetch(base+'/api/workspace',{headers})).json();
      assert.equal(state.id,workspace.id);
      assert.equal(state.rows[0].id,payment.id);
      const post=async(origin,body,key)=>fetch(base+'/api/workspace',{method:'POST',headers:{...headers,origin,'idempotency-key':key},body:JSON.stringify(body)});
      assert.equal((await post('https://wrong.example',{action:'settings',label:'invalid'},'bad')).status,403);
      const replay=await post(origin,{action:'pay',label:'Migration check',amount:123},'same-request');
      assert.equal((await replay.json()).id,payment.id);
    }finally{server.kill('SIGTERM');await stopped;}
  }
  console.log('Passed migration, existing sign-in, preserved IDs and retries, loopback and proxied HTTPS checks.');
}finally{
  await closeDatabase();
  if(replica)await replica.stop();
  await rm(directory,{recursive:true,force:true});
}
