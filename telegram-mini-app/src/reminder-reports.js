import {HttpError} from './auth.js';
import {CHALLENGE} from './challenge.js';
const DAY=86400000;
const reminder="(o.event_key LIKE 'activity-progress:%' OR o.event_key LIKE 'checkin-reminder:%' OR o.event_key LIKE 'challenge-update:%')";
const state="CASE WHEN o.status='pending' AND o.attempts>=5 THEN 'failed' WHEN o.status='cancelled' THEN 'skipped' ELSE o.status END";
export async function reminderReport(store,actor,params=new URLSearchParams(),christmas){
 if(actor?.role!=='admin')throw new HttpError(403,'Admin access required.');
 const now=store.now(),today=new Date(now).toISOString().slice(0,10),day=params.get('date')||today;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)throw new HttpError(400,'Choose a valid UTC date.');
 const status=params.get('status')||'all',type=params.get('type')||'all';
 if(!['all','pending','sent','failed','skipped'].includes(status)||!['all','progress','checkin','challenge'].includes(type))throw new HttpError(400,'Choose a valid reminder filter.');
 const start=Date.parse(day),retainedSince=now-7*DAY;
 const recent=await store.db.prepare(`SELECT CAST(o.created_at / 86400000 AS BIGINT) AS day_number,${state} AS delivery_status,COUNT(*) AS count FROM telegram_outbox o WHERE ${reminder} AND o.created_at>=? GROUP BY CAST(o.created_at / 86400000 AS BIGINT),${state} ORDER BY day_number DESC`).all(retainedSince);
 const daily=new Map();for(const r of recent){const date=new Date(Number(r.day_number)*DAY).toISOString().slice(0,10);if(!daily.has(date))daily.set(date,{date,total:0,sent:0,pending:0,failed:0,skipped:0});const d=daily.get(date);d[r.delivery_status]=Number(r.count);d.total+=Number(r.count);}
 const clauses=[reminder,'o.created_at>=?','o.created_at<?','o.created_at>=?'],values=[start,start+DAY,retainedSince];
 if(status!=='all'){clauses.push(`${state}=?`);values.push(status);}
 if(type!=='all'){clauses.push('o.event_key LIKE ?');values.push(type==='progress'?'activity-progress:%':type==='challenge'?'challenge-update:%':'checkin-reminder:%');}
 const where=clauses.join(' AND '),total=Number((await store.db.prepare(`SELECT COUNT(*) AS n FROM telegram_outbox o WHERE ${where}`).get(...values)).n);
 const requested=Number(params.get('page')||1);if(!Number.isSafeInteger(requested)||requested<1)throw new HttpError(400,'Choose a valid page.');
 const pages=Math.max(1,Math.ceil(total/50)),page=Math.min(requested,pages);
 const rows=await store.db.prepare(`SELECT o.event_key,o.body,o.created_at,o.retry_at,o.attempts,${state} AS delivery_status,a.username,u.name,COALESCE(s.enabled,0) AS enabled,COALESCE(d.blocked,0) AS blocked
 FROM telegram_outbox o LEFT JOIN users u ON u.telegram_id=o.telegram_id LEFT JOIN accounts a ON a.user_id=u.id LEFT JOIN telegram_subscribers s ON s.telegram_id=o.telegram_id LEFT JOIN telegram_delivery_state d ON d.telegram_id=o.telegram_id
 WHERE ${where} ORDER BY o.created_at DESC,o.event_key LIMIT 50 OFFSET ?`).all(...values,(page-1)*50);
 return {date:day,generatedAt:now,schedule:'Daily at 12:00 UTC',progressEnds:christmas?(await christmas.settings()).settings.end-1:CHALLENGE.end,retainedSince,retentionDays:7,daily:[...daily.values()],summary:daily.get(day)||{date:day,total:0,sent:0,pending:0,failed:0,skipped:0},page,pages,total,status,type,entries:rows.map(r=>({key:r.event_key,name:r.username||r.name||'Telegram member',type:r.event_key.includes(':winter:')?'Christmas':r.event_key.startsWith('activity-progress:')?'Progress':r.event_key.startsWith('challenge-update:')?'Challenge':'Check-in',status:r.delivery_status,attempts:Number(r.attempts),queuedAt:Number(r.created_at),retryAt:r.delivery_status==='pending'?Number(r.retry_at):null,message:r.body,note:r.delivery_status==='sent'?'Accepted by Telegram; read status unavailable.':r.delivery_status==='failed'?'Retry limit reached; exact historical error not recorded.':r.delivery_status==='skipped'?'Cancelled or no longer needed; exact historical reason not recorded.':!r.enabled?'Updates currently off.':r.blocked?'Delivery currently blocked.':'Waiting for delivery or retry.'}))};
}
