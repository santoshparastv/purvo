import {CHALLENGE,Challenge} from './challenge.js';
const dayOf=now=>new Date(now).toISOString().slice(0,10);
export const isChallengeReminder=item=>item.event_key.startsWith('challenge-update:');
export async function challengeReminder(store,telegramId){
 const now=store.now();
 if(now<CHALLENGE.start||now>=CHALLENGE.end)return null;
 const person=await store.db.prepare(`SELECT u.id,a.completed_at,e.joined_at FROM users u LEFT JOIN accounts a ON a.user_id=u.id LEFT JOIN challenge_entries e ON e.user_id=u.id AND e.campaign=? WHERE u.telegram_id=?`).get(CHALLENGE.id,telegramId);
 if(!person?.joined_at){
  const partner=await store.db.prepare('SELECT 1 FROM challenge_partner WHERE campaign=?').get(CHALLENGE.id);
  const count=await store.db.prepare('SELECT COUNT(*) AS n FROM challenge_entries WHERE campaign=?').get(CHALLENGE.id);
  if(!partner||Number(count.n)>=CHALLENGE.pool)return null;
  // Seven distinct activity days are required; do not invite users too late to finish.
  const daysLeft=Math.floor((Date.parse(dayOf(CHALLENGE.end))-Date.parse(dayOf(now)))/86400000)+1;
  if(daysLeft<7)return null;
  return {button:'Join the TON challenge →',text:`YOUR 1 TON CHALLENGE STARTS HERE ✨\n\nYou haven’t joined the PRUVO Challenge yet!\n\nOpen PRUVO${person?.completed_at?'':', complete your profile'}, then tap Join Challenge to reserve your place.\n\nCheck in on 7 days, complete 5 spins on each of 7 days, invite 5 new friends, get 3 friends qualified and complete verified Partner signup. See the challenge for all qualification details.\n\nComplete every requirement before the deadline and pass verification to earn 1 TON, subject to the available reward pool. Joining alone does not earn the reward.\n\nStart today and build your progress!`};
 }
 if(!person.completed_at)return null;
 const c=await new Challenge(store).status(person.id),p=c.progress;
 if(c.requirementsMet)return null;
 const pending=[p.checkins<7?`☀ Check-in days: ${p.checkins}/7`:null,p.spinDays<7?`✦ Complete spin days: ${p.spinDays}/7 (5 spins per day)`:null,p.referrals<5?`👥 New friends: ${p.referrals}/5`:null,p.qualified<3?`✓ Qualified friends: ${p.qualified}/3`:null,c.signup?.status!=='verified'?`↗ Partner signup: ${c.signup?.status==='pending'?'Awaiting verification':c.signup?.status==='rejected'?'Review your submission and resubmit':'Submit for verification'}`:null].filter(Boolean);
 return {button:'View my challenge progress →',text:`YOUR TON CHALLENGE PROGRESS ✨\n\nYou’re in! Here’s what is still pending:\n\n${pending.join('\n')}`};
}
export async function queueChallengeReminders(store){
 const now=store.now(),day=dayOf(now);
 if(now<CHALLENGE.start||now>=CHALLENGE.end)return {challengeQueued:0};
 const people=await store.db.prepare(`SELECT s.telegram_id FROM telegram_subscribers s WHERE s.enabled=1
 AND NOT EXISTS(SELECT 1 FROM telegram_delivery_state d WHERE d.telegram_id=s.telegram_id AND d.blocked=1)
 AND NOT EXISTS(SELECT 1 FROM telegram_outbox o WHERE o.telegram_id=s.telegram_id AND (o.event_key LIKE ? OR o.event_key LIKE ? OR o.event_key LIKE ?) AND ((o.event_key LIKE 'challenge-update:%' AND o.status='sent') OR (o.status='pending' AND o.owner<>'')))
 AND NOT EXISTS(SELECT 1 FROM telegram_outbox o WHERE o.event_key='challenge-update:' || ? || ':' || s.telegram_id)`).all(`activity-progress:${day}:%`,`checkin-reminder:${day}:%`,`challenge-update:${day}:%`,day);
 let challengeQueued=0;
 for(const p of people){
  const message=await challengeReminder(store,p.telegram_id);if(!message)continue;
  await store.tx(async()=>{
   const inserted=await store.db.prepare('INSERT OR IGNORE INTO telegram_outbox(event_key,telegram_id,body,retry_at,created_at) VALUES(?,?,?,?,?)').run(`challenge-update:${day}:${p.telegram_id}`,p.telegram_id,message.text,now,now);
   challengeQueued+=Number(inserted.changes);
   await store.db.prepare("UPDATE telegram_outbox SET status='cancelled' WHERE telegram_id=? AND status='pending' AND owner='' AND (event_key LIKE ? OR event_key LIKE ?)").run(p.telegram_id,`activity-progress:${day}:%`,`checkin-reminder:${day}:%`);
  });
 }
 return {challengeQueued};
}
