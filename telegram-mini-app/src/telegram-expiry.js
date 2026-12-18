import {QueueClient} from '@vercel/queue';
export const DAY=86400000;
const queue=new QueueClient();
export const callback=handler=>queue.handleNodeCallback(handler);
export async function wake(due,now=Date.now()){
 const bucket=Math.ceil(due/60000);
 const delaySeconds=Math.max(0,Math.ceil((bucket*60000-now)/1000));
 return queue.send('pruvo-delete',{bucket},{delaySeconds,retentionSeconds:172800,idempotencyKey:'expire-'+bucket});
}
export async function rememberSent(store,chat,m){
 if(!m||String(m.chat?.id)!==String(chat)||m.chat.type!=='private'||!Number.isSafeInteger(m.message_id)||m.message_id<=0)return;
 const due=Math.max(store.now(),Number(m.date||0)*1000)+DAY;
 try{
 await store.db.prepare('INSERT INTO telegram_expiry(chat_id,message_id,due_at) VALUES(?,?,?) ON CONFLICT DO NOTHING').run(String(chat),m.message_id,due);
 if(process.env.VERCEL_ENV==='production')await wake(due);
 }catch{console.error('Telegram expiry scheduling failed');}
}
export async function drain(db,token,fetcher=fetch,now=Date.now){
 const until=Date.now()+35000;let processed=0;
 while(Date.now()<until){
 const rows=await db.prepare('SELECT * FROM telegram_expiry WHERE due_at<=? AND retry_at<=? AND state=0 ORDER BY due_at LIMIT 10').all(now(),now());
 if(!rows.length)break;
 await Promise.all(rows.map(async r=>{
 const k=[r.chat_id,r.message_id];
 const lease=await db.prepare('UPDATE telegram_expiry SET retry_at=? WHERE chat_id=? AND message_id=? AND state=0 AND retry_at<=?').run(now()+90000,...k,now());
 if(!lease.changes)return;
 let result;
 try{result=await(await fetcher('https://api.telegram.org/bot'+token+'/deleteMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:r.chat_id,message_id:Number(r.message_id)}),signal:AbortSignal.timeout(6000)})).json()}catch{result={}}
 const state=result.ok||/message to delete not found/i.test(result.description||'')?1:now()>=Number(r.due_at)+DAY?2:0;
 const retry=now()+Math.max(60000,Number(result.parameters?.retry_after||0)*1000);
 await db.prepare('UPDATE telegram_expiry SET state=?,retry_at=? WHERE chat_id=? AND message_id=?').run(state,retry,...k);
 processed++;
 }));
 }
 const pending=await db.prepare('SELECT MIN(retry_at) AS next FROM telegram_expiry WHERE state=0 AND due_at<=?').get(now());
 if(pending?.next!=null&&process.env.VERCEL_ENV==='production')await wake(Math.max(now()+1000,Number(pending.next)));
 return processed;
}
