import {dispatchWebhooks} from '@/lib/store.mjs';
import {timingSafeEqual,createHash} from 'node:crypto';
const digest=(value:string)=>createHash('sha256').update(value).digest();
export async function GET(req:Request){
  const secret=process.env.CRON_SECRET;
  if(!secret||!timingSafeEqual(digest(req.headers.get('authorization')||''),digest('Bearer '+secret))){
    return Response.json({error:'Unauthorized'},{status:401});
  }
  return Response.json(await dispatchWebhooks(),{headers:{'Cache-Control':'no-store'}});
}
