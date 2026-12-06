import {MongoMemoryReplSet} from 'mongodb-memory-server-core';
import {spawn} from 'node:child_process';
const repl=await MongoMemoryReplSet.create({replSet:{count:1},binary:{version:'8.0.16'}});
try{
  const child=spawn(process.execPath,['--test','tests/ledger.test.mjs'],{stdio:'inherit',env:{...process.env,MONGODB_URI:repl.getUri('nextpay_test'),NEXTPAY_MONGO_TEST:'isolated',MONGODB_DB:'nextpay_test'}});
  process.exitCode=await new Promise(resolve=>child.on('exit',code=>resolve(code??1)));
}finally{await repl.stop();}
