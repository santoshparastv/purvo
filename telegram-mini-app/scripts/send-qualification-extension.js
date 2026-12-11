// Explicit one-off operator action. Default is a read-only preview; --send delivers once.
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {CHALLENGE} from '../src/challenge.js';
import {displayName} from '../src/notification-name.js';
const send=process.argv.includes('--send'),run='qualification-extension:2026-12-17';
if(!process.env.DATABASE_URL||!process.env.BOT_TOKEN)throw Error('Production credentials required.');
const client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000});await client.connect();
try{
 await client.query('BEGIN READ ONLY');
 const {rows}=await client.query(`WITH daily AS (
 SELECT user_id,type,(to_timestamp(created_at/1000.0) AT TIME ZONE 'UTC')::date AS day,COUNT(*)::int AS n
 FROM ledger WHERE created_at >= $1 AND created_at < $2 AND type IN ('daily','spin') GROUP BY user_id,type,day
 ), activity AS (
 SELECT user_id,COUNT(*) FILTER(WHERE type='daily')::int AS checks,COUNT(*) FILTER(WHERE type='spin' AND n>=5)::int AS spin_days,COALESCE(SUM(n) FILTER(WHERE type='spin'),0)::int AS spins FROM daily GROUP BY user_id
 ), friends AS (
 SELECT u.referrer_id,COUNT(*)::int AS referrals,COUNT(*) FILTER(WHERE a.completed_at IS NOT NULL AND COALESCE(x.checks,0)>=3 AND COALESCE(x.spins,0)>=10)::int AS qualified
 FROM users u LEFT JOIN accounts a ON a.user_id=u.id LEFT JOIN activity x ON x.user_id=u.id
 WHERE u.kind='telegram' AND u.created_at >= $1 AND u.created_at < $2 GROUP BY u.referrer_id
 ) SELECT u.telegram_id,u.name,a.full_name,a.username,s.enabled,s.topic_id,COALESCE(ds.blocked,0) AS blocked,
 COALESCE(x.checks,0)::int AS checks,COALESCE(x.spin_days,0)::int AS spin_days,COALESCE(f.referrals,0)::int AS referrals,COALESCE(f.qualified,0)::int AS qualified
 FROM challenge_entries e JOIN users u ON u.id=e.user_id LEFT JOIN accounts a ON a.user_id=u.id
 LEFT JOIN activity x ON x.user_id=u.id LEFT JOIN friends f ON f.referrer_id=u.id
 LEFT JOIN telegram_subscribers s ON s.telegram_id=u.telegram_id LEFT JOIN telegram_delivery_state ds ON ds.telegram_id=u.telegram_id
 WHERE e.campaign=$3 AND e.joined_at<$4 AND u.kind='telegram'`,[CHALLENGE.start,CHALLENGE.end,CHALLENGE.id,CHALLENGE.enrollmentEnd]);
 await client.query('COMMIT');
 if(rows.length!==71)throw Error('Registered audience changed; expected 71. Nothing sent.');
 const qualified=p=>p.checks>=7&&p.spin_days>=7&&p.referrals>=5&&p.qualified>=3;
 const message=p=>{
  const greeting=`Hi ${displayName(p,'there')}!`,deadline='17 December 2026, 11:59 PM IST (18:29 UTC)';
  if(qualified(p))return `🎉 Congratulations — you’ve completed your TON Challenge goals!\n\n${greeting}\n\nYour check-ins, spin days and referral requirements are complete. You qualify for the 1 TON challenge reward.\n\nCheck the Mini App for reward processing and withdrawal status after the challenge closes. This message is not a payment confirmation.\n\nGreat work, and thank you for being part of PRUVO!`;
  const pending=[];
  if(p.referrals<5)pending.push(`👥 Refer ${5-p.referrals} more new friend${5-p.referrals===1?'':'s'} through your referral link (${p.referrals}/5 completed).`);
  if(p.qualified<3)pending.push(`✅ Get ${3-p.qualified} more referred friend${3-p.qualified===1?'':'s'} qualified (${p.qualified}/3 completed). Each needs a completed profile, 3 check-in days and 10 total spins.`);
  if(p.checks<7)pending.push(`☀️ Check in on ${7-p.checks} more UTC day${7-p.checks===1?'':'s'} (${p.checks}/7 completed).`);
  if(p.spin_days<7)pending.push(`🎯 Complete all 5 spins on ${7-p.spin_days} more UTC day${7-p.spin_days===1?'':'s'} (${p.spin_days}/7 completed).`);
  return `💎 Your 1 TON Challenge — finish your remaining goals!\n\n${greeting}\n\nYou’re already registered, and your progress is saved. Here’s exactly what’s left:\n\n${pending.join('\n\n')}\n\n⏰ Complete these goals by ${deadline} to qualify. Daily activity resets at 00:00 UTC.\n\nNew challenge registrations are closed. This completion window is for existing participants only.\n\nOpen PRUVO and take your next step today!`;
 };
 const audience=rows.filter(p=>Number(p.enabled)===1&&!Number(p.blocked));
 audience.sort((a,b)=>Number(b.referrals<5)-Number(a.referrals<5)||b.referrals-a.referrals||b.checks-a.checks);
 console.log(JSON.stringify({send,registered:rows.length,eligible:audience.length,updatesOff:rows.filter(p=>Number(p.enabled)!==1).length,blocked:rows.filter(p=>Number(p.enabled)===1&&Number(p.blocked)).length,qualified:rows.filter(qualified).length,deadline:new Date(CHALLENGE.end).toISOString(),sample:message({...audience[0],name:'Member',full_name:'Member',username:'Member'})}));
 if(send){
  if(Date.now()>=CHALLENGE.end)throw Error('Completion deadline passed. Nothing sent.');
  const telegram=async(method,body)=>{const response=await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});return response.json();};
  const bot=await telegram('getMe',{});if(!bot.ok||bot.result.username!=='pruvo_app_bot')throw Error('Wrong bot; nothing sent.');
  const totals={sent:0,failed:0,unknown:0,alreadyAttempted:0};
  for(const p of audience){
   const key=run+':'+p.telegram_id,owner=randomUUID(),text=message(p),now=Date.now();
   const result=await client.query(`INSERT INTO telegram_outbox(event_key,telegram_id,body,status,attempts,retry_at,owner,created_at)
    SELECT $1,$2,$3,'sending',1,$4,$5,$4 WHERE EXISTS(SELECT 1 FROM telegram_subscribers WHERE telegram_id=$2 AND enabled=1)
    AND NOT EXISTS(SELECT 1 FROM telegram_delivery_state WHERE telegram_id=$2 AND blocked=1)
    ON CONFLICT(event_key) DO NOTHING RETURNING event_key`,[key,p.telegram_id,text,now,owner]);
   if(!result.rowCount){totals.alreadyAttempted++;continue;}
   const payload={chat_id:p.telegram_id,text,reply_markup:{inline_keyboard:[[{text:qualified(p)?'View my reward status →':'View my challenge progress →',web_app:{url:'https://pruvo-alpha.vercel.app/#challenge'}}]]}};
   if(p.topic_id)payload.message_thread_id=Number(p.topic_id);
   let response;try{response=await telegram('sendMessage',payload);}catch{response={unknown:true};}
   const status=response.ok?'sent':response.unknown?'unknown':'cancelled';
   await client.query('UPDATE telegram_outbox SET status=$1 WHERE event_key=$2 AND owner=$3',[status,key,owner]);
   if(response.ok)totals.sent++;else if(response.unknown)totals.unknown++;else totals.failed++;
   if(response.error_code===429){console.log(JSON.stringify({rateLimited:true,...totals}));break;}
   if((totals.sent+totals.failed+totals.unknown)%15===0)console.log(JSON.stringify(totals));
   await new Promise(resolve=>setTimeout(resolve,220));
  }
  console.log(JSON.stringify({finished:true,...totals}));
 }
}finally{await client.end();}
