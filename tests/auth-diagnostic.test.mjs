import test from 'node:test';
import assert from 'node:assert/strict';
import {authDiagnostic} from '../lib/auth-diagnostic.mjs';
test('classifies database failures without exposing connection details',()=>{
  assert.equal(authDiagnostic({code:18}),'DB_CREDENTIALS');
  assert.equal(authDiagnostic({name:'MongoServerSelectionError'}),'DB_CONNECTION');
  assert.equal(authDiagnostic({code:'NEXTPAY_DB_CONFIG'}),'DB_CONFIG');
  assert.equal(authDiagnostic({message:'sensitive connection string'}),'AUTH_SERVER');
});
