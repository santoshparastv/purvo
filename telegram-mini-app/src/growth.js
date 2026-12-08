import {publicName} from './public-name.js';
import {rewardPolicy} from './reward-policy.js';
import {HttpError} from './auth.js';
import {enqueueNotification} from './notifications.js';
import {notificationName} from './notification-name.js';
export const DAY=86400000;
const day=ms=>new Date(ms).toISOString().slice(0,10);
export const dailyWindowStart=ms=>Math.floor(ms/DAY)*DAY;

// Existing daily claims carry forward. Only a new claim can award a milestone.
export async function streakStatus(store,uid,at=store.now()){
  const rows=await store.db.prepare("SELECT created_at FROM ledger WHERE user_id=? AND type='daily' ORDER BY created_at DESC").all(uid);
  const dates=new Set(rows.map(r=>day(dailyWindowStart(r.created_at)))),today=day(dailyWindowStart(at));
  const claimed=dates.has(today);let cursor=Date.parse(today)-(claimed?0:DAY),count=0;
  while(dates.has(day(cursor))){count++;cursor-=DAY;}
  const rules=await rewardPolicy(store);
  const cycleDay=count?((count-1)%30)+1:0;
  return {days:count,cycleDay,claimed,nextMilestone:cycleDay<7||cycleDay===30?7:30,nextBonus:cycleDay<7||cycleDay===30?rules.streak7:rules.streak30,resetAt:dailyWindowStart(at)+DAY};
}
export async function resolveReferrer(store,code){
  if(typeof code!=='string')return null;
  // Legacy opaque codes remain valid; username aliases have a separate namespace.
  if(/^[a-f0-9]{16}$/.test(code))return store.db.prepare("SELECT id,telegram_id FROM users WHERE referral_code=? AND kind='telegram'").get(code);
  if(!/^u_[a-z][a-z0-9_]{3,23}$/.test(code))return null;
  return store.db.prepare("SELECT u.id,u.telegram_id FROM referral_aliases a JOIN users u ON u.id=a.user_id WHERE a.alias=? AND u.kind='telegram'").get(code.slice(2));
}
export async function recordActivity(store,uid){
  await store.db.prepare('INSERT INTO user_activity(user_id,last_seen) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET last_seen=excluded.last_seen WHERE user_activity.last_seen<?').run(uid,store.now(),store.now()-60000);
}
async function teamRows(store,uid,offset){
  return store.db.prepare(`SELECT a.public_id AS memberId,a.username,
    u.name AS telegram_name,t.username AS telegram_username,
    q.friend_id AS qualified,
    COALESCE(v.last_seen,u.created_at) AS lastSeen,p.sent_at AS pingAt,COALESCE(s.enabled,0) AS updates
    FROM users u JOIN accounts a ON a.user_id=u.id
    LEFT JOIN telegram_names t ON t.user_id=u.id
    LEFT JOIN user_activity v ON v.user_id=u.id LEFT JOIN referral_qualifications q ON q.friend_id=u.id
    LEFT JOIN preferences pref ON pref.user_id=u.id
    LEFT JOIN referral_pings p ON p.friend_id=u.id AND p.referrer_id=u.referrer_id
    LEFT JOIN telegram_subscribers s ON s.telegram_id=u.telegram_id
    WHERE u.referrer_id=? AND u.kind='telegram' ORDER BY u.created_at DESC,u.id LIMIT 30 OFFSET ?`).all(uid,offset);
}
export async function referralTeam(store,uid,offset=0){
  await store.requireOnboarding(uid);
  if(!Number.isSafeInteger(offset)||offset<0)throw new HttpError(400,'Invalid team page.');
  const now=store.now();
  const counts=await store.db.prepare(`SELECT COUNT(*) AS total,
    COALESCE(SUM(CASE WHEN COALESCE(v.last_seen,u.created_at)>? THEN 1 ELSE 0 END),0) AS active,
    COALESCE(SUM(CASE WHEN q.friend_id IS NOT NULL THEN 1 ELSE 0 END),0) AS qualified
    FROM users u JOIN accounts a ON a.user_id=u.id
    LEFT JOIN user_activity v ON v.user_id=u.id LEFT JOIN referral_qualifications q ON q.friend_id=u.id
    WHERE u.referrer_id=? AND u.kind='telegram'`).get(now-DAY,uid);
  const rows=await teamRows(store,uid,offset),active=Number(counts.active);
  return {total:Number(counts.total),active,inactive:Number(counts.total)-active,qualified:Number(counts.qualified),
    qualification:'profile_complete',nextOffset:offset+30<counts.total?offset+30:null,
    members:rows.map(r=>({id:r.memberId,username:r.username,name:publicName({username:r.username,telegramUsername:r.telegram_username,telegramName:r.telegram_name}),qualified:!!r.qualified,active:r.lastSeen>now-DAY,
      canPing:r.lastSeen<=now-DAY&&!!r.updates&&(!r.pingAt||r.pingAt<=now-DAY),
      pingStatus:r.lastSeen>now-DAY?'Active':!r.updates?'Updates off':r.pingAt>now-DAY?'Ping queued':'Ping'}))};
}
export async function pingReferral(store,uid,data){
  await store.requireOnboarding(uid);
  if(Object.keys(data).some(k=>k!=='memberId')||typeof data.memberId!=='string')throw new HttpError(400,'Choose a team member.');
  return store.tx(async()=>{
    const friend=await store.db.prepare("SELECT u.id,u.telegram_id,a.username,COALESCE(v.last_seen,u.created_at) AS lastSeen FROM users u JOIN accounts a ON a.user_id=u.id LEFT JOIN user_activity v ON v.user_id=u.id WHERE a.public_id=? AND u.referrer_id=? AND u.kind='telegram'").get(data.memberId,uid);
    if(!friend)throw new HttpError(404,'Team member not found.');
    const now=store.now();
    if(friend.lastSeen>now-DAY)throw new HttpError(409,'This member is already active.');
    const subscriber=await store.db.prepare('SELECT enabled FROM telegram_subscribers WHERE telegram_id=?').get(friend.telegram_id);
    if(!subscriber?.enabled)throw new HttpError(409,'This member has not enabled Telegram updates.');
    const last=await store.db.prepare('SELECT sent_at FROM referral_pings WHERE referrer_id=? AND friend_id=?').get(uid,friend.id);
    if(last?.sent_at>now-DAY)throw new HttpError(429,'You can ping this member once every 24 hours.');
    const cap=await store.db.prepare('SELECT COUNT(*) AS n FROM referral_pings WHERE referrer_id=? AND sent_at>?').get(uid,now-DAY);
    if(cap.n>=10)throw new HttpError(429,'You can send up to 10 team pings in 24 hours.');
    const ownerName=await notificationName(store,uid);
    await store.db.prepare('INSERT INTO referral_pings VALUES(?,?,?) ON CONFLICT(referrer_id,friend_id) DO UPDATE SET sent_at=excluded.sent_at').run(uid,friend.id,now);
    await enqueueNotification(store,friend.id,`team-ping:${uid}:${friend.id}:${now}`,`${ownerName} invited you back to PRUVO.\n\nClaim your daily tPRU and keep your streak going. Complete your profile if your referral is still pending.\n\nOpen PRUVO to continue. You can pause these updates in Settings or send /stop.`);
    return {queued:true};
  });
}

export async function pingAllReferrals(store,uid){
 await store.requireOnboarding(uid);
 return store.tx(async()=>{
  const now=store.now(),ownerName=await notificationName(store,uid);
  const eligible=`SELECT u.id,u.telegram_id FROM users u
   JOIN accounts a ON a.user_id=u.id
   JOIN telegram_subscribers s ON s.telegram_id=u.telegram_id AND s.enabled=1
   LEFT JOIN user_activity v ON v.user_id=u.id
   LEFT JOIN referral_pings p ON p.referrer_id=? AND p.friend_id=u.id
   LEFT JOIN telegram_delivery_state d ON d.telegram_id=u.telegram_id
   WHERE u.referrer_id=? AND u.kind='telegram'
   AND COALESCE(v.last_seen,u.created_at)<=? AND (p.sent_at IS NULL OR p.sent_at<=?)
   AND COALESCE(d.blocked,0)=0`;
  const args=[uid,uid,now-DAY,now-DAY];
  const {n}=await store.db.prepare(`SELECT COUNT(*) AS n FROM (${eligible}) eligible`).get(...args);
  if(!Number(n))return {queued:0};
  const message=`${ownerName} invited you back to PRUVO.\n\nYour next move starts here. Complete tasks, claim daily tPRU and try your daily spins.\n\nOpen PRUVO and keep progressing with your team.\n\nPause reminders in Settings or send /stop.`;
  await store.db.prepare(`INSERT INTO telegram_outbox(event_key,telegram_id,body,retry_at,created_at)
   SELECT 'team-ping:' || ? || ':' || eligible.id || ':' || ?,eligible.telegram_id,?,?,? FROM (${eligible}) eligible
   WHERE 1=1 ON CONFLICT(event_key) DO NOTHING`).run(uid,String(now),message,now,now,...args);
  await store.db.prepare(`INSERT INTO referral_pings(referrer_id,friend_id,sent_at)
   SELECT ?,eligible.id,? FROM (${eligible}) eligible WHERE 1=1
   ON CONFLICT(referrer_id,friend_id) DO UPDATE SET sent_at=excluded.sent_at`).run(uid,now,...args);
  return {queued:Number(n)};
 });
}
