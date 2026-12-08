import {timingSafeEqual} from 'node:crypto';
import {HttpError,digest} from './auth.js';
const DAY=86400000;
export const reminderDay=now=>new Date(now).toISOString().slice(0,10);
export function verifyReminderCron(header,secret){
 if(!secret||secret.length<32||typeof header!=='string'||!timingSafeEqual(Buffer.from(digest(header)),Buffer.from(digest('Bearer '+secret))))throw new HttpError(401,'Unauthorized scheduler.');
}
export async function queueCheckinReminders(store){
 const now=store.now(),day=reminderDay(now),dayStart=Date.parse(day+'T00:00:00Z');
 const text='Your next move is waiting ✨\n\nIt’s been a while since your last check-in. Come back to PRUVO, claim today’s tPRU and build your streak.\n\nOne small check-in. Keep your progress moving.\n\nTap below to open PRUVO.\nManage reminders in Settings → Telegram updates.';
 return store.tx(async()=>{
  const result=await store.db.prepare(`INSERT INTO telegram_outbox(event_key,telegram_id,body,retry_at,created_at)
   SELECT 'checkin-reminder:' || ? || ':' || u.id,u.telegram_id,?,?,?
   FROM users u JOIN accounts a ON a.user_id=u.id JOIN telegram_subscribers s ON s.telegram_id=u.telegram_id
   WHERE u.kind='telegram' AND a.completed_at IS NOT NULL AND s.enabled=1
   AND NOT EXISTS(SELECT 1 FROM telegram_outbox o WHERE o.event_key='activity-progress:' || ? || ':' || u.id)
   AND NOT EXISTS(SELECT 1 FROM telegram_delivery_state d WHERE d.telegram_id=u.telegram_id AND d.blocked=1)
   AND COALESCE((SELECT MAX(l.created_at) FROM ledger l WHERE l.user_id=u.id AND l.type='daily'),a.completed_at)<=?
   AND NOT EXISTS(SELECT 1 FROM ledger l WHERE l.user_id=u.id AND l.type='daily' AND l.created_at>=?)
   ON CONFLICT(event_key) DO NOTHING`).run(day,text,now,now,day,now-DAY,dayStart);
  return {queued:Number(result.changes),day};
 });
}
export async function reminderStillNeeded(store,item){
 if(!item.event_key.startsWith('checkin-reminder:'))return true;
 const now=store.now(),day=reminderDay(now);
 if(!item.event_key.startsWith('checkin-reminder:'+day+':'))return false;
 const user=await store.db.prepare(`SELECT u.id,a.completed_at,(SELECT MAX(created_at) FROM ledger WHERE user_id=u.id AND type='daily') AS last_claim
  FROM users u JOIN accounts a ON a.user_id=u.id WHERE u.telegram_id=?`).get(item.telegram_id);
 return !!user&&user.completed_at!=null&&Number(user.last_claim??user.completed_at)<=now-DAY&&Number(user.last_claim??0)<Date.parse(day+'T00:00:00Z');
}
