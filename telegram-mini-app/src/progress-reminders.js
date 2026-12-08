import {CHALLENGE} from './challenge.js';
const dayOf=now=>new Date(now).toISOString().slice(0,10);
export const isProgressReminder=item=>item.event_key.startsWith('activity-progress:');
const active=now=>now>=CHALLENGE.start&&now<CHALLENGE.end;
export function progressMessage(rows,now){
 const today=dayOf(now),checkins=new Set(),spins=new Map();
 for(const r of rows){const day=dayOf(Number(r.created_at));if(r.type==='daily')checkins.add(day);else spins.set(day,(spins.get(day)||0)+1);}
 const spinDays=[...spins.values()].filter(n=>n>=5).length;
 const needsCheck=checkins.size<7&&!checkins.has(today),remainingSpins=spinDays<7?Math.max(0,5-(spins.get(today)||0)):0;
 if(!needsCheck&&!remainingSpins)return null;
 const bar=n=>'●'.repeat(Math.min(7,n))+'○'.repeat(Math.max(0,7-n));
 const pending=[needsCheck?'☀ Check in today and keep your streak moving.':null,remainingSpins?`✦ Finish ${remainingSpins} more spin${remainingSpins===1?'':'s'} today to complete your spin day.`:null].filter(Boolean);
 return `YOUR PRUVO PROGRESS ✨\n${today} · UTC\n\nCheck-in days: ${Math.min(7,checkins.size)}/7\n${bar(checkins.size)}\nComplete spin days: ${Math.min(7,spinDays)}/7\n${bar(spinDays)}\n\nYour next moves today:\n${pending.join('\n')}\n\nA little progress today adds up. Make your next move!`;
}
export async function queueProgressReminders(store){
 const now=store.now(),day=dayOf(now);if(!active(now))return {progressQueued:0};
 // Fetch activity once for this bounded campaign, rather than querying each participant.
 const people=await store.db.prepare(`SELECT u.id,u.telegram_id FROM challenge_entries e JOIN users u ON u.id=e.user_id JOIN accounts a ON a.user_id=u.id JOIN telegram_subscribers s ON s.telegram_id=u.telegram_id
 WHERE e.campaign=? AND u.kind='telegram' AND a.completed_at IS NOT NULL AND s.enabled=1
 AND NOT EXISTS(SELECT 1 FROM telegram_delivery_state d WHERE d.telegram_id=u.telegram_id AND d.blocked=1)
 AND NOT EXISTS(SELECT 1 FROM telegram_outbox o WHERE o.event_key='activity-progress:' || ? || ':' || u.id)
 AND NOT EXISTS(SELECT 1 FROM telegram_outbox o WHERE o.event_key='checkin-reminder:' || ? || ':' || u.id AND (o.status='sent' OR o.owner<>''))`).all(CHALLENGE.id,day,day);
 const rows=await store.db.prepare(`SELECT l.user_id,l.type,l.created_at FROM ledger l JOIN challenge_entries e ON e.user_id=l.user_id AND e.campaign=? WHERE l.type IN ('daily','spin') AND l.created_at>=? AND l.created_at<?`).all(CHALLENGE.id,CHALLENGE.start,Math.min(now+1,CHALLENGE.end));
 const activity=new Map();for(const row of rows){if(!activity.has(row.user_id))activity.set(row.user_id,[]);activity.get(row.user_id).push(row);}
 return store.tx(async()=>{let progressQueued=0;for(const p of people){const text=progressMessage(activity.get(p.id)||[],now);if(!text)continue;
  const result=await store.db.prepare('INSERT OR IGNORE INTO telegram_outbox(event_key,telegram_id,body,retry_at,created_at) VALUES(?,?,?,?,?)').run(`activity-progress:${day}:${p.id}`,p.telegram_id,text,now,now);progressQueued+=Number(result.changes);
  await store.db.prepare("UPDATE telegram_outbox SET status='cancelled' WHERE event_key=? AND status='pending' AND owner=''").run(`checkin-reminder:${day}:${p.id}`);
 }return {progressQueued};});
}
export async function refreshProgressReminder(store,item){
 const now=store.now();if(!active(now)||!item.event_key.startsWith(`activity-progress:${dayOf(now)}:`))return null;
 const person=await store.db.prepare(`SELECT u.id FROM users u JOIN challenge_entries e ON e.user_id=u.id AND e.campaign=? WHERE u.telegram_id=?`).get(CHALLENGE.id,item.telegram_id);if(!person)return null;
 const rows=await store.db.prepare("SELECT type,created_at FROM ledger WHERE user_id=? AND type IN ('daily','spin') AND created_at>=? AND created_at<?").all(person.id,CHALLENGE.start,Math.min(now+1,CHALLENGE.end));
 return progressMessage(rows,now);
}
