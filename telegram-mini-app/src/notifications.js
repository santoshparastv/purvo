import {refreshChristmasReminder} from './christmas-reminders.js';
import {rememberSent} from './telegram-expiry.js';
import {isChallengeReminder,challengeReminder} from './challenge-reminders.js';
import {notificationName} from './notification-name.js';
import {isProgressReminder,refreshProgressReminder} from './progress-reminders.js';
import {reminderStillNeeded} from './checkin-reminders.js';
import {randomUUID} from 'node:crypto';
import {HttpError} from './auth.js';

export async function installNotificationState(store){
 await store.db.exec(`CREATE TABLE IF NOT EXISTS telegram_delivery_state(telegram_id TEXT PRIMARY KEY,blocked BIGINT NOT NULL DEFAULT 0,reason TEXT NOT NULL DEFAULT '',updated_at BIGINT NOT NULL);
 CREATE TABLE IF NOT EXISTS telegram_preference_changes(id TEXT PRIMARY KEY,telegram_id TEXT NOT NULL,enabled BIGINT NOT NULL,source TEXT NOT NULL,created_at BIGINT NOT NULL);
 CREATE TABLE IF NOT EXISTS notification_migrations(id TEXT PRIMARY KEY,completed_at BIGINT NOT NULL);`);
}
export async function migrateNotificationDefaults(store){
 return store.tx(async()=>{
  if(await store.db.prepare("SELECT 1 FROM notification_migrations WHERE id='default-on-v1'").get())return;
  // Separate legacy delivery suppression from an explicitly recorded user preference.
  const blocked=await store.db.prepare(`SELECT s.telegram_id FROM telegram_subscribers s WHERE s.enabled=0
   AND NOT EXISTS(SELECT 1 FROM telegram_preference_changes p WHERE p.telegram_id=s.telegram_id)
   AND NOT EXISTS(SELECT 1 FROM user_request_history h JOIN users u ON u.id=h.user_id WHERE u.telegram_id=s.telegram_id AND h.action='/api/notifications' AND h.method='POST' AND h.status=200)
   AND NOT EXISTS(SELECT 1 FROM telegram_updates t WHERE ABS(t.completed_at-s.updated_at)<10000)`).all();
  for(const row of blocked){await markDeliveryUnavailable(store,row.telegram_id,'Legacy delivery unavailable');await store.db.prepare('UPDATE telegram_subscribers SET enabled=1 WHERE telegram_id=?').run(row.telegram_id);}
  await store.db.prepare(`INSERT INTO telegram_subscribers(telegram_id,enabled,topic_id,updated_at) SELECT telegram_id,1,NULL,? FROM users WHERE kind='telegram' AND telegram_id IS NOT NULL ON CONFLICT(telegram_id) DO NOTHING`).run(store.now());
  await store.db.prepare("INSERT INTO notification_migrations VALUES('default-on-v1',?)").run(store.now());
 });
}
export async function markDeliveryUnavailable(store,telegramId,reason='Telegram blocked delivery'){
 await store.tx(async()=>{
  await store.db.prepare(`INSERT INTO telegram_delivery_state VALUES(?,1,?,?) ON CONFLICT(telegram_id) DO UPDATE SET blocked=1,reason=excluded.reason,updated_at=excluded.updated_at`).run(String(telegramId),reason,store.now());
  await store.db.prepare("UPDATE telegram_outbox SET status='cancelled' WHERE telegram_id=? AND status='pending'").run(String(telegramId));
 });
}
export async function rememberTelegramDelivery(store,telegramId,topicId=null){
 await store.tx(async()=>{
  await store.db.prepare('INSERT OR IGNORE INTO telegram_subscribers(telegram_id,enabled,topic_id,updated_at) VALUES(?,1,?,?)').run(String(telegramId),topicId,store.now());
  await store.db.prepare('UPDATE telegram_subscribers SET topic_id=? WHERE telegram_id=?').run(topicId,String(telegramId));
  await store.db.prepare('DELETE FROM telegram_delivery_state WHERE telegram_id=?').run(String(telegramId));
 });
}
export async function setSubscription(store,telegramId,enabled,topicId=null,source='user'){
  await store.tx(async()=>{
    await store.db.prepare(`INSERT INTO telegram_subscribers(telegram_id,enabled,topic_id,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(telegram_id) DO UPDATE SET enabled=excluded.enabled,topic_id=excluded.topic_id,updated_at=excluded.updated_at`).run(String(telegramId),Number(enabled),topicId,store.now());
    await store.db.prepare('INSERT INTO telegram_preference_changes VALUES(?,?,?,?,?)').run(randomUUID(),String(telegramId),Number(enabled),source,store.now());
    if(!enabled)await store.db.prepare("UPDATE telegram_outbox SET status='cancelled' WHERE telegram_id=? AND status='pending'").run(String(telegramId));
  });
}
export async function notificationSettings(store,uid,enabled){
  const user=await store.db.prepare('SELECT telegram_id FROM users WHERE id=?').get(uid);
  if(user?.telegram_id)await store.db.prepare('INSERT OR IGNORE INTO telegram_subscribers(telegram_id,enabled,topic_id,updated_at) VALUES(?,1,NULL,?)').run(user.telegram_id,store.now());
  const row=user?.telegram_id?await store.db.prepare('SELECT * FROM telegram_subscribers WHERE telegram_id=?').get(user.telegram_id):null;
  if(enabled!==undefined){
    if(typeof enabled!=='boolean')throw new HttpError(400,'Choose whether notifications are enabled.');
    if(!row)throw new HttpError(409,'Start the PRUVO bot first to enable Telegram updates.');
    await setSubscription(store,user.telegram_id,enabled,row.topic_id);
  }
  const delivery=row?await store.db.prepare('SELECT blocked FROM telegram_delivery_state WHERE telegram_id=?').get(user.telegram_id):null;
  return {available:!!row,enabled:enabled??!!row?.enabled,deliveryAvailable:!!row&&!delivery?.blocked};
}
export async function enqueueNotification(store,uid,eventKey,text){
  const user=await store.db.prepare('SELECT telegram_id FROM users WHERE id=?').get(uid);
  if(!user?.telegram_id)return;
  const subscriber=await store.db.prepare('SELECT enabled FROM telegram_subscribers WHERE telegram_id=?').get(user.telegram_id);
  if(!subscriber?.enabled||await store.db.prepare('SELECT 1 FROM telegram_delivery_state WHERE telegram_id=? AND blocked=1').get(user.telegram_id))return;
  await store.db.prepare('INSERT OR IGNORE INTO telegram_outbox(event_key,telegram_id,body,retry_at,created_at) VALUES(?,?,?,?,?)').run(eventKey,user.telegram_id,text,store.now(),store.now());
}
export async function flushNotifications({store,christmas,botToken,origin,fetcher=fetch,limit=2,deadline=Infinity,pauseMs=0}){
  if(!botToken)return;
  for(let i=0;i<limit&&Date.now()<deadline;i++){
    const now=store.now(),owner=randomUUID();
    const item=await store.tx(async()=>{
      await store.db.prepare('DELETE FROM telegram_outbox WHERE created_at < ?').run(now-7*86400000);
      const row=await store.db.prepare(`SELECT o.*,s.topic_id FROM telegram_outbox o JOIN telegram_subscribers s ON s.telegram_id=o.telegram_id
        WHERE o.status='pending' AND o.retry_at<=? AND o.attempts<5 AND s.enabled=1 AND NOT EXISTS(SELECT 1 FROM telegram_delivery_state d WHERE d.telegram_id=o.telegram_id AND d.blocked=1) ORDER BY o.created_at,o.event_key LIMIT 1`).get(now);
      if(!row)return null;
      await store.db.prepare('UPDATE telegram_outbox SET owner=?,retry_at=?,attempts=attempts+1 WHERE event_key=?').run(owner,now+30000,row.event_key);
      return row;
    });
    if(!item)return;
    if(item.event_key.startsWith('referral-qualified:')){
      const name=await notificationName(store,item.event_key.slice('referral-qualified:'.length));
      item.body=item.body.replace(/^✅ .*? joined your team/,()=>`✅ ${name} joined your team`);
    }
    if(item.event_key.startsWith('team-ping:')){
      const name=await notificationName(store,item.event_key.split(':')[1]);
      item.body=item.body.replace(/^.*? invited you back to PRUVO\./,()=>`${name} invited you back to PRUVO.`);
    }
    let challengeMessage;
    if(isChallengeReminder(item)){
      const day=new Date(store.now()).toISOString().slice(0,10);
      if(item.event_key.startsWith('challenge-update:'+day+':')){
        challengeMessage=item.event_key.includes(':winter:')?await refreshChristmasReminder(christmas,item):await challengeReminder(store,item.telegram_id);
      }
      item.body=challengeMessage?.text;
    }
    if(isProgressReminder(item))item.body=await refreshProgressReminder(store,item);
    if(!item.body||!await reminderStillNeeded(store,item)){
      await store.db.prepare("UPDATE telegram_outbox SET status='cancelled' WHERE event_key=? AND owner=?").run(item.event_key,owner);continue;
    }
    if(pauseMs)await new Promise(resolve=>setTimeout(resolve,pauseMs));
    const payload={chat_id:Number(item.telegram_id),text:item.body,reply_markup:{inline_keyboard:[[{text:challengeMessage?challengeMessage.button:isProgressReminder(item)?'Continue my progress →':'Open PRUVO',web_app:{url:challengeMessage?origin+'/#'+(challengeMessage.route||'challenge'):isProgressReminder(item)?origin+'/#tasks':origin}}]]}};
    if(item.topic_id)payload.message_thread_id=item.topic_id;
    let result;
    try{const r=await fetcher(`https://api.telegram.org/bot${botToken}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(2500)});result=await r.json();}
    catch{continue;}
    if(result.ok){await rememberSent(store,item.telegram_id,result.result);await store.db.prepare("UPDATE telegram_outbox SET status='sent',body=? WHERE event_key=? AND owner=?").run(item.body,item.event_key,owner);}
    else if(result.error_code===403||(result.error_code===400&&/chat not found/i.test(result.description||''))){await markDeliveryUnavailable(store,item.telegram_id,result.error_code===403?'Telegram blocked delivery':'Telegram chat not found');}
    else if(result.error_code===400){await store.db.prepare("UPDATE telegram_outbox SET status='cancelled' WHERE event_key=? AND owner=?").run(item.event_key,owner);}
    else{
      const seconds=Number.isSafeInteger(result.parameters?.retry_after)?Math.min(3600,Math.max(1,result.parameters.retry_after)):30*Math.pow(2,item.attempts);
      await store.db.prepare('UPDATE telegram_outbox SET retry_at=? WHERE event_key=? AND owner=?').run(store.now()+seconds*1000,item.event_key,owner);
    }
  }
}
