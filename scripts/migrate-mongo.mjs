import {MongoClient} from 'mongodb';
import {PGlite} from '@electric-sql/pglite';
import pg from 'pg';
import {access} from 'node:fs/promises';
import {join} from 'node:path';
import {connectMongo} from '../lib/mongo.mjs';

// Offline cutover for an MVP-sized dataset. No writes to the source database.
const tables=['np_merchants','np_accounts','np_records','np_ledger','np_retries','np_login_limits'];
async function migrate(){
  const uri=process.env.MONGODB_URI;
  if(!uri) throw Error('Configure MONGODB_URI before importing.');
  const path=process.env.NEXTPAY_DATA||'.nextpay';
  if(!process.env.DATABASE_URL) await access(join(path,'PG_VERSION'));
  const source=process.env.DATABASE_URL?new pg.Client({connectionString:process.env.DATABASE_URL}):new PGlite(path);
  const target=new MongoClient(uri,{serverSelectionTimeoutMS:8000});
  try{
    if(source instanceof pg.Client) await source.connect();
    await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot={};
    for(const name of tables){
      const exists=(await source.query('select to_regclass($1) as relation',[name])).rows[0].relation;
      snapshot[name]=exists?(await source.query('select * from '+name)).rows:[];
    }
    if(!snapshot.np_merchants.length) throw Error('Source contains no merchant workspaces.');
    await source.query('COMMIT');
    const initialized=await connectMongo(uri);
    await initialized.close();
    const db=target.db(process.env.MONGODB_DB||undefined);
    await target.withSession(session=>session.withTransaction(async()=>{
      for(const name of tables){
        if(await db.collection(name).findOne({},{session,projection:{_id:1}}))throw Error('Import requires empty NextPay collections.');
        const docs=snapshot[name].map(row=>{
          const doc={...row};
          if('amount' in doc){
            doc.amount=Number(doc.amount);
            if(!Number.isSafeInteger(doc.amount)) throw Error('Amount exceeds supported range.');
          }
          for(const field of ['expires','created','until_at']) if(doc[field]) doc[field]=new Date(doc[field]);
          return doc;
        });
        if(docs.length) await db.collection(name).insertMany(docs,{session});
        if(await db.collection(name).countDocuments({},{session})!==docs.length)throw Error('Count verification failed.');
      }
    },{writeConcern:{w:'majority'}}));
    console.log('Imported and verified:',Object.fromEntries(tables.map(n=>[n,snapshot[n].length])));
  }finally{
    await target.close();
    if(source instanceof pg.Client)await source.end();else await source.close();
  }
}
migrate().catch(error=>{console.error('Migration failed:',error.message.replace(/mongodb(?:\+srv)?:\/\/\S+/gi,'[connection string]'));process.exitCode=1;});
