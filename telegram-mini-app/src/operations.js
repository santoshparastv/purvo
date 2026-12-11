import {displayName} from './notification-name.js';
import {HttpError} from './auth.js';
import {CHALLENGE} from './challenge.js';
import {spinRewards} from './content.js';
export async function operationsReport(store,actor){
 if(actor?.role!=='admin')throw new HttpError(403,'Admin access required.');
 const db=store.db,now=store.now(),start=Date.parse(new Date(now).toISOString().slice(0,10));
 const all=(sql,...args)=>db.prepare(sql).all(...args),one=(sql,...args)=>db.prepare(sql).get(...args);
 const challenge=await one(`SELECT COUNT(*) AS joined FROM challenge_entries WHERE campaign=?`,CHALLENGE.id);
 const partner=await all('SELECT status,COUNT(*) AS count FROM challenge_signups WHERE campaign=? GROUP BY status',CHALLENGE.id);
 const notifications=await one(`SELECT COUNT(*) AS registered,COALESCE(SUM(CASE WHEN s.enabled=1 THEN 1 ELSE 0 END),0) AS enabled,COALESCE(SUM(CASE WHEN s.enabled=0 THEN 1 ELSE 0 END),0) AS optedOut,COALESCE(SUM(CASE WHEN d.blocked=1 THEN 1 ELSE 0 END),0) AS blocked FROM telegram_subscribers s LEFT JOIN telegram_delivery_state d ON d.telegram_id=s.telegram_id`);
 const outbox=await all('SELECT status,COUNT(*) AS count FROM telegram_outbox GROUP BY status');
 const broadcasts=await all('SELECT status,COUNT(*) AS count FROM broadcast_deliveries GROUP BY status');
 const errors=await all(`SELECT h.action,h.status,COUNT(*) AS count,MAX(h.created_at) AS lastSeen FROM user_request_history h JOIN users u ON u.id=h.user_id WHERE u.kind='telegram' AND h.created_at>=? AND h.status>=400 GROUP BY h.action,h.status ORDER BY COUNT(*) DESC LIMIT 30`,start);
 const latest=await all(`SELECT u.id,a.username,a.full_name AS fullName,u.name,u.created_at AS joined,a.completed_at AS onboarded FROM users u LEFT JOIN accounts a ON a.user_id=u.id WHERE u.kind='telegram' ORDER BY u.created_at DESC,u.id LIMIT 10`);
 const social=await all(`SELECT l.type,COUNT(*) AS completions,COALESCE(SUM(l.points),0) AS points FROM ledger l JOIN users u ON u.id=l.user_id WHERE u.kind='telegram' AND l.created_at>=? AND l.type='social' GROUP BY l.type`,start);
 return {generatedAt:now,timezone:'UTC',challenge:{...challenge,pool:CHALLENGE.pool,remaining:Math.max(0,CHALLENGE.pool-Number(challenge.joined)),partner,payoutReady:false},notifications,outbox,broadcasts,errors,latest:latest.map(u=>({...u,displayName:displayName(u)})),social,spinRewards,adsProvider:store.adsgramBlockId?'Adsgram':'House video',notes:['Challenge, subscribers and broadcast totals are current snapshots. Errors and social rewards cover today in UTC.','Notification queue shows retained rows; sent/cancelled rows are cleaned after seven days. Enabled updates and Telegram delivery availability are separate.','HTTP errors cover authenticated requests recorded by PRUVO, not client crashes, infrastructure outages or all bot errors.','Qualification is separate from payout status. Review TON withdrawals for pending, approved and confirmed payments.']};
}
