import {MongoClient} from 'mongodb';

export async function connectMongo(uri) {
  const client=new MongoClient(uri,{serverSelectionTimeoutMS:8000,maxPoolSize:10});
  try {
    await client.connect();
    const db=client.db(process.env.MONGODB_DB || undefined);
    const hello=await db.command({hello:1});
    if(!hello.setName && hello.msg!=='isdbgrid') throw Error('NextPay needs a MongoDB replica set or sharded cluster.');
    const merchants=db.collection('np_merchants'), accounts=db.collection('np_accounts');
    const records=db.collection('np_records'), ledger=db.collection('np_ledger');
    const retries=db.collection('np_retries'),limits=db.collection('np_login_limits');
    await Promise.all([
      merchants.createIndex({id:1},{unique:true}),merchants.createIndex({session_hash:1},{unique:true}),
      accounts.createIndex({email:1},{unique:true}),accounts.createIndex({merchant:1},{unique:true}),
      records.createIndex({id:1},{unique:true}),records.createIndex({merchant:1,kind:1}),
      records.createIndex({merchant:1,created:-1,id:1}),
      records.createIndex({secret_hash:1},{partialFilterExpression:{kind:'key'}}),
      retries.createIndex({merchant:1,key:1},{unique:true}),ledger.createIndex({operation:1},{unique:true}),
      limits.createIndex({email_hash:1},{unique:true}),limits.createIndex({until_at:1},{expireAfterSeconds:0})
    ]);
    function operations(session) {
      const opts=session?{session}:{}, update={...opts,returnDocument:'after',projection:{_id:0}};
      const one=(collection,filter,projection)=>collection.findOne(filter,{...opts,projection:{_id:0,...projection}});
      const insert=async(collection,document)=>{await collection.insertOne({...document},opts);return document;};
      const recordFields={id:1,kind:1,label:1,amount:1,status:1,related:1,created:1};
      const linkKinds={$in:['link','invoice']};
      const expires=()=>new Date(Date.now()+7*86400000);
      const post=(operation,amount,debit,credit)=>insert(ledger,{operation,amount,debit,credit});
      const joinMerchant={$lookup:{from:'np_merchants',localField:'merchant',foreignField:'id',as:'workspace'}};
      return {
        dueEvents:now=>records.find({kind:'event',status:{$in:['pending','failed','sending']},$or:[{next_run:null},{next_run:{$lte:now}}]},{...opts,projection:{_id:0,merchant:1,id:1}}).sort({created:1,id:1}).limit(12).toArray(),
        claimEvent:(merchant,id,lease,until,now,manual)=>records.findOneAndUpdate({merchant,id,kind:'event',$or:[
          {status:{$in:manual?['pending','failed','exhausted']:['pending','failed']},...(manual?{}:{$or:[{next_run:null},{next_run:{$lte:now}}]})},
          {status:'sending',next_run:{$lte:now}}
        ]},{$set:{status:'sending',lease,next_run:until},$inc:{attempts:1}},update),
        eventObject:(merchant,id)=>one(records,{merchant,id},{id:1,related:1,kind:1,amount:1}),
        finishEvent:(status,next_run,id,lease)=>records.findOneAndUpdate({id,lease},{$set:{status,next_run,lease:null}},{...update,projection:{_id:0,id:1,status:1}}),
        checkoutReceipt:(related,paymentId)=>one(records,{...(paymentId?{$or:[{related},{id:paymentId}]}:{related}),kind:'pay',status:{$in:['captured','refunded']}},{id:1,status:1}),
        async createRecord(id,merchant,kind,label,amount,status,related,secret_hash){
          const visible={id,kind,label,amount:Number(amount),status,related,created:new Date()};
          await insert(records,{...visible,merchant,secret_hash});return visible;
        },
        countAttempt(email_hash){
          const expired={$lte:[{$ifNull:['$until_at',new Date(0)]},'$$NOW']};
          return limits.findOneAndUpdate({email_hash},[{$set:{
            attempts:{$cond:[expired,1,{$add:['$attempts',1]}]},
            until_at:{$cond:[expired,{$add:['$$NOW',600000]},'$until_at']}
          }}],{...update,upsert:true});
        },
        findAccount:email=>one(accounts,{email}),
        legacyWorkspace:session_hash=>one(merchants,{session_hash},{id:1}),
        createMerchant:(id,session_hash,name)=>insert(merchants,{id,session_hash,name}),
        createAccount:(email,merchant,salt,verifier)=>insert(accounts,{email,merchant,salt,verifier,expires:expires()}),
        rotateSession:(session_hash,id)=>merchants.updateOne({id},{$set:{session_hash}},opts),
        extendSession:merchant=>accounts.updateOne({merchant},{$set:{expires:expires()}},opts),
        clearAttempts:email_hash=>limits.deleteOne({email_hash},opts),
        revokeSession:(replacement,session_hash)=>merchants.updateOne({session_hash},{$set:{session_hash:replacement}},opts),
        async keyOwner(secret_hash){const row=await one(records,{secret_hash,kind:'key',status:'active'});return row&&{id:row.merchant,keyId:row.id};},
        activeKey:(merchant,id)=>one(records,{merchant,id,kind:'key',status:'active'},{id:1}),
        anyActiveKey:merchant=>records.find({merchant,kind:'key',status:'active'},{...opts,projection:{_id:0,id:1}}).sort({created:-1}).limit(1).next(),
        orderDetails:id=>one(records,{id,kind:linkKinds},{id:1,merchant:1,kind:1,label:1,amount:1,status:1,created:1}),
        latestPayment:related=>records.find({related,kind:'pay'},{...opts,projection:{_id:0,id:1,status:1,label:1,amount:1,created:1}}).sort({created:-1,id:-1}).limit(1).next(),
        sessionOwner:session_hash=>merchants.aggregate([
          {$match:{session_hash}},
          {$lookup:{from:'np_accounts',localField:'id',foreignField:'merchant',as:'account'}},
          {$match:{'account.expires':{$gt:new Date()}}},
          {$project:{_id:0,id:1,name:1}}
        ],opts).next(),
        async totals(){
          if(!session){
            const [merchants,payments,pending,sum]=await Promise.all([
              accounts.countDocuments({},opts),
              records.countDocuments({kind:'pay'},opts),
              records.countDocuments({kind:'event',status:'pending'},opts),
              records.aggregate([{$match:{kind:'pay',status:'captured'}},{$group:{_id:null,net:{$sum:'$amount'}}}],opts).next()
            ]);
            return {merchants,payments,pending,net:sum?.net||0};
          }
          const merchants=await accounts.countDocuments({},opts);
          const payments=await records.countDocuments({kind:'pay'},opts);
          const pending=await records.countDocuments({kind:'event',status:'pending'},opts);
          const sum=await records.aggregate([{$match:{kind:'pay',status:'captured'}},{$group:{_id:null,net:{$sum:'$amount'}}}],opts).next();
          return {merchants,payments,pending,net:sum?.net||0};
        },
        activity:()=>records.aggregate([{$match:{kind:{$in:['pay','refund','event']}}},{$sort:{created:-1,id:1}},{$limit:50},joinMerchant,{$project:{_id:0,id:1,kind:1,amount:1,status:1,created:1,name:{$first:'$workspace.name'}}}],opts).toArray(),
        merchantName:id=>one(merchants,{id},{name:1}),
        records:merchant=>records.find({merchant},{...opts,projection:{_id:0,...recordFields}}).sort({created:-1,id:1}).toArray(),
        async publicBill(id){
          const r=await one(records,{id,kind:linkKinds});
          if(!r)return null;
          const m=await one(merchants,{id:r.merchant},{name:1});
          return {id,label:r.label,amount:r.amount,status:r.status,kind:r.kind,related:r.related,name:m.name};
        },
        activeHooks:merchant=>records.find({merchant,kind:'hook',status:'active'},{...opts,projection:{_id:0,id:1}}).toArray(),
        checkout:id=>one(records,{id,kind:linkKinds}),
        lockMerchant:id=>merchants.updateOne({id},{$inc:{revision:1}},opts),
        replay:(merchant,key)=>one(retries,{merchant,key}),
        captureEntry:(id,amount)=>post(id,amount,'sandbox clearing','merchant payable'),
        markPaid:id=>records.updateOne({id},{$set:{status:'paid'}},opts),
        refundable:(merchant,id)=>one(records,{merchant,id,kind:'pay',status:'captured'}),
        markRefunded:id=>records.updateOne({id},{$set:{status:'refunded'}},opts),
        refundEntry:(id,amount)=>post(id,amount,'merchant payable','sandbox clearing'),
        revoke:(merchant,id)=>records.findOneAndUpdate({merchant,id,kind:{$in:['key','hook']},status:'active'},{$set:{status:'revoked'}},{...update,projection:{_id:0,id:1,status:1}}),
        rename:(name,id)=>merchants.findOneAndUpdate({id},{$set:{name}},{...update,projection:{_id:0,name:1}}),
        event:(merchant,id)=>one(records,{merchant,id,kind:'event'}),
        endpoint:id=>one(records,{id,status:'active'},{label:1}),
        delivery:(status,id)=>records.findOneAndUpdate({id},{$set:{status}},{...update,projection:{_id:0,id:1,status:1}}),
        saveReplay:(merchant,key,fingerprint,json)=>insert(retries,{merchant,key,fingerprint,result:JSON.parse(json)})
      };
    }
    const wrap=ops=>({async query(name,args=[]){
      const result=await ops[name](...args);
      return {rows:Array.isArray(result)?result:result?[result]:[]};
    }});
    return {
      close:()=>client.close(),
      read:fn=>fn(wrap(operations(undefined))),
      run:fn=>client.withSession(session=>session.withTransaction(()=>fn(wrap(operations(session))),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}}))
    };
  }catch(error){await client.close();throw error;}
}
