import test from 'node:test';
import assert from 'node:assert/strict';
import {trustedJsonOrigin} from '../lib/origin.mjs';
const request=(origin,host='127.0.0.1:3001')=>({headers:new Headers({origin,host,'content-type':'application/json','x-forwarded-host':'untrusted.example'})});
test('loopback host and port must match browser origin',()=>{
  for(const host of ['127.0.0.1:3001','localhost:3001','[::1]:3001']) assert.ok(trustedJsonOrigin(request('http://'+host,host),''));
  assert.equal(trustedJsonOrigin(request('http://localhost:3001'),''),null);
  assert.equal(trustedJsonOrigin(request('null'),''),null);
});
test('public deployments use the pinned HTTPS origin behind proxies',()=>{
  const site='https://pay.example';
  assert.equal(trustedJsonOrigin(request(site),site).protocol,'https:');
  for(const other of ['https://other.example','http://pay.example','https://pay.example:444']) assert.equal(trustedJsonOrigin(request(other),site),null);
});
