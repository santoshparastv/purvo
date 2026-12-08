// Explicit operator command. Defaults to a read-only audience count; --send delivers.
import {randomUUID} from 'node:crypto';
import {challengeReminder} from '../src/challenge-reminders.js';
import {CHALLENGE} from '../src/challenge.js';
import {postgresSQL} from '../src/database.js';
const connection=process.env.DATABASE_URL,origin=process.env.PRUVO_DELIVERY_ORIGIN||process.env.APP_ORIGIN;
if(!connection||!origin||!process.env.BOT_TOKEN)throw Error('Production database, app origin and bot token are required.');
if(new URL(origin).protocol!=='https:')throw Error('An HTTPS production origin is required.');
const endpoint='https://'+new URL(connection).hostname+'/sql';
async function query(sql,params=[]){
 const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','Neon-Connection-String':connection},body:JSON.stringify({query:sql,params}),signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error('Database request failed: '+response.status);
 const result=await response.json();
 for(const field of result.fields||[])if([20,1700].includes(field.dataTypeID))for(const row of result.rows)if(row[field.name]!==null)row[field.name]=Number(row[field.name]);
 return result.rows;
}
const store={now:()=>Date.now(),db:{prepare:sql=>({get:async(...p)=>(await query(postgresSQL(sql),p))[0],all:(...p)=>query(postgresSQL(sql),p)})},requireOnboarding:async uid=>{const [row]=await query('SELECT completed_at FROM accounts WHERE user_id=$1',[uid]);if(!row?.completed_at)throw Error('Profile incomplete');}};
const day=new Date().toISOString().slice(0,10);
if(Date.now()<CHALLENGE.start||Date.now()>=CHALLENGE.end)throw Error('Challenge is not active.');
const retryExcluded=process.argv.includes('--retry-excluded');
const audience=retryExcluded?await query(`SELECT s.telegram_id,s.topic_id,d.reason,d.updated_at FROM users u JOIN telegram_subscribers s ON s.telegram_id=u.telegram_id JOIN telegram_delivery_state d ON d.telegram_id=u.telegram_id WHERE s.enabled=1 AND d.blocked=1 AND NOT EXISTS(SELECT 1 FROM telegram_outbox o WHERE o.event_key=$1||u.telegram_id) ORDER BY s.telegram_id`,['challenge-update:2026-12-01:']):await query(`SELECT s.telegram_id,s.topic_id FROM telegram_subscribers s WHERE s.enabled=1 AND (NOT $5 OR EXISTS(SELECT 1 FROM telegram_outbox o WHERE o.telegram_id=s.telegram_id AND o.event_key LIKE $3 AND o.status='pending')) AND NOT EXISTS(SELECT 1 FROM telegram_delivery_state d WHERE d.telegram_id=s.telegram_id AND d.blocked=1) AND NOT EXISTS(SELECT 1 FROM telegram_outbox o WHERE o.telegram_id=s.telegram_id AND (o.event_key LIKE $1 OR o.event_key LIKE $2 OR o.event_key LIKE $3) AND ((o.event_key LIKE $3 AND o.status='sent') OR (o.status='pending' AND o.owner<>'' AND o.retry_at>$4)))`,[`activity-progress:${day}:%`,`checkin-reminder:${day}:%`,`challenge-update:${day}:%`,Date.now(),process.argv.includes('--pending-only')]);
console.log(JSON.stringify({day,eligible:audience.length,send:process.argv.includes('--send'),retryExcluded}));
if(retryExcluded){console.log(JSON.stringify({previousReasons:audience.reduce((a,p)=>{a[p.reason]=(a[p.reason]||0)+1;return a;},{})}));if(audience.length!==40)throw Error('Expected exactly the 40 excluded recipients. No sends performed.');}
if(!process.argv.includes('--send'))process.exit(0);
const bot=await(await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/getMe`,{signal:AbortSignal.timeout(10000)})).json();
if(!bot.ok||bot.result.username!=='pruvo_app_bot')throw Error('Expected PRUVO bot credentials. Nothing sent.');
const totals={sent:0,skipped:0,pending:0,failed:0};let index=0;
await Promise.all(Array.from({length:3},async()=>{
 while(index<audience.length){const person=audience[index++];
  const message=await challengeReminder(store,person.telegram_id);if(!message){totals.skipped++;continue;}
  const now=Date.now(),key=`challenge-update:${day}:${person.telegram_id}`,owner=randomUUID();
  // A single statement inserts and leases the message. Concurrent operators cannot send it twice.
  const inserted=await query(`INSERT INTO telegram_outbox(event_key,telegram_id,body,retry_at,created_at,owner,attempts)
   SELECT $1,$2,$3,$4,$5,$6,1 WHERE EXISTS(SELECT 1 FROM telegram_subscribers WHERE telegram_id=$2 AND enabled=1)
   AND ($11 OR NOT EXISTS(SELECT 1 FROM telegram_delivery_state WHERE telegram_id=$2 AND blocked=1))
   AND NOT EXISTS(SELECT 1 FROM telegram_outbox WHERE telegram_id=$2 AND (event_key LIKE $7 OR event_key LIKE $8 OR event_key LIKE $9) AND ((event_key LIKE $9 AND status='sent') OR (status='pending' AND owner<>'' AND retry_at>$5)))
   ON CONFLICT(event_key) DO UPDATE SET owner=excluded.owner,retry_at=excluded.retry_at,body=excluded.body,status='pending',attempts=telegram_outbox.attempts+1 WHERE telegram_outbox.attempts<5 AND ((telegram_outbox.status='pending' AND telegram_outbox.retry_at<=$5) OR (telegram_outbox.status='cancelled' AND $10)) RETURNING event_key`,[key,person.telegram_id,message.text,now+120000,now,owner,`activity-progress:${day}:%`,`checkin-reminder:${day}:%`,`challenge-update:${day}:%`,process.argv.includes('--retry-cancelled'),retryExcluded]);
  if(!inserted.length){totals.skipped++;continue;}
  await query(`UPDATE telegram_outbox SET status='cancelled' WHERE telegram_id=$1 AND status='pending' AND owner='' AND (event_key LIKE $2 OR event_key LIKE $3)`,[person.telegram_id,`activity-progress:${day}:%`,`checkin-reminder:${day}:%`]);
  const payload={chat_id:Number(person.telegram_id),text:message.text,reply_markup:{inline_keyboard:[[{text:message.button,web_app:{url:origin+'/#challenge'}}]]}};
  if(person.topic_id)payload.message_thread_id=person.topic_id;
  let result;try{result=await(await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)})).json();}catch{totals.pending++;continue;}
  if(!result.ok)console.log(JSON.stringify({telegramError:result.error_code,reason:result.description}));
  const status=result.ok?'sent':[400,403].includes(result.error_code)?'cancelled':'pending';
  await query('UPDATE telegram_outbox SET status=$1,retry_at=$2 WHERE event_key=$3 AND owner=$4',[status,Date.now()+Math.max(30,Number(result.parameters?.retry_after)||0)*1000,key,owner]);
  if(result.error_code===403||(result.error_code===400&&/chat not found/i.test(result.description||'')))await query(`INSERT INTO telegram_delivery_state VALUES($1,1,'Telegram chat unavailable',$2) ON CONFLICT(telegram_id) DO UPDATE SET blocked=1,reason=excluded.reason,updated_at=excluded.updated_at`,[person.telegram_id,Date.now()]);
  if(result.ok){totals.sent++;if(retryExcluded)await query("UPDATE telegram_delivery_state SET blocked=0,reason='Delivery confirmed by Telegram',updated_at=$2 WHERE telegram_id=$1 AND updated_at=$3",[person.telegram_id,Date.now(),person.updated_at]);}else if(status==='pending')totals.pending++;else totals.failed++;
  if((totals.sent+totals.failed+totals.pending)%20===0)console.log(JSON.stringify(totals));
 }
}));
console.log(JSON.stringify({day,...totals,finished:true}));
