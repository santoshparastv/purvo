import {displayName} from './notification-name.js';
import {randomUUID} from 'node:crypto';
import {isIP} from 'node:net';
import {HttpError} from './auth.js';
const DAY=86400000;
const admin=a=>{if(a?.role!=='admin')throw new HttpError(403,'Admin access required.');};
const page=p=>{const n=Number(p.get('offset')||0);if(!Number.isSafeInteger(n)||n<0||n>1000000)throw new HttpError(400,'Invalid page.');return n;};
export function clientIP(req,vercel){const value=vercel?req.headers['x-vercel-forwarded-for']:req.socket?.remoteAddress;return typeof value==='string'&&isIP(value)?value:null;}
export class UserAudit{
 constructor(store,market){this.s=store;this.db=store.db;this.market=market;this.nextCleanup=0;}
 async initialize(){await this.db.exec(`CREATE TABLE IF NOT EXISTS user_request_history(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),created_at BIGINT NOT NULL,method TEXT NOT NULL,action TEXT NOT NULL,status INTEGER NOT NULL,ip TEXT,device TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS user_request_history_user ON user_request_history(user_id,created_at,id);
 CREATE INDEX IF NOT EXISTS admin_referrer_users ON users(referrer_id,kind);
 CREATE INDEX IF NOT EXISTS user_request_history_expiry ON user_request_history(created_at);`);}
 async record({uid,method,path,status,ip,agent}){
  if(this.s.now()>=this.nextCleanup){this.nextCleanup=this.s.now()+60000;await this.db.prepare('DELETE FROM user_request_history WHERE id IN (SELECT id FROM user_request_history WHERE created_at<? ORDER BY created_at LIMIT 5000)').run(this.s.now()-90*DAY);}
  // Successful polling is not a user action. Keep failures and explicit writes.
  if(method==='GET'&&status<400&&['/api/me','/api/social-tasks','/api/ton-reward','/api/wallet','/api/wallet/balance','/api/wallet/activity'].includes(path))return;
  // Record route names, never request bodies, query strings, headers or tokens.
  const action=/^\/api\/[a-z/-]{1,80}$/.test(path)?path:'/api/other';
  const device=/android/i.test(agent)?'Android':/iphone|ipad/i.test(agent)?'iOS':/windows/i.test(agent)?'Windows':/macintosh|mac os/i.test(agent)?'macOS':/linux/i.test(agent)?'Linux':'Unknown';
  await this.db.prepare('INSERT INTO user_request_history VALUES(?,?,?,?,?,?,?,?)').run(randomUUID(),uid,this.s.now(),method,action,status,ip,device);
 }
 async search(actor,p){admin(actor);const offset=page(p),q=(p.get('q')||'').trim();if(q.length>100)throw new HttpError(400,'Search is too long.');
 const pattern='%'+q.toLowerCase().replace(/[\\%_]/g,'\\$&')+'%';
 const rows=await this.db.prepare(`SELECT u.id,u.name,u.telegram_id AS telegramId,u.created_at AS joined,a.username,a.full_name AS fullName,a.email,a.public_id AS publicId,a.completed_at AS onboarded,v.last_seen AS lastSeen FROM users u LEFT JOIN accounts a ON a.user_id=u.id LEFT JOIN user_activity v ON v.user_id=u.id WHERE u.kind='telegram' AND (?='' OR u.id=? OR u.telegram_id=? OR a.public_id=? OR LOWER(a.username) LIKE ? ESCAPE '\\' OR LOWER(u.name) LIKE ? ESCAPE '\\' OR LOWER(a.full_name) LIKE ? ESCAPE '\\' OR LOWER(a.email) LIKE ? ESCAPE '\\') ORDER BY u.created_at DESC,u.id LIMIT 51 OFFSET ?`).all(q,q,q,q,pattern,pattern,pattern,pattern,offset);
 const users=rows.slice(0,50).map(u=>({...u,displayName:displayName(u)}));
 if(users.length){
 const teams=await this.db.prepare(`SELECT u.referrer_id AS owner,COUNT(*) AS total,COALESCE(SUM(CASE WHEN COALESCE(v.last_seen,u.created_at)>? THEN 1 ELSE 0 END),0) AS active,COALESCE(SUM(CASE WHEN q.friend_id IS NOT NULL THEN 1 ELSE 0 END),0) AS qualified FROM users u LEFT JOIN user_activity v ON v.user_id=u.id LEFT JOIN referral_qualifications q ON q.friend_id=u.id WHERE u.kind='telegram' AND u.referrer_id IN (${users.map(()=>'?').join(',')}) GROUP BY u.referrer_id`).all(this.s.now()-DAY,...users.map(u=>u.id));
 for(const u of users){const c=teams.find(t=>t.owner===u.id)||{total:0,active:0,qualified:0};u.team={total:c.total,active:c.active,qualified:c.qualified,inactive:c.total-c.active,pending:c.total-c.qualified};}
 }
 return {users,nextOffset:rows.length>50?offset+50:null};
 }
 async teamCounts(uid){
 const counts=await this.db.prepare(`SELECT COUNT(*) AS total,COALESCE(SUM(CASE WHEN COALESCE(v.last_seen,u.created_at)>? THEN 1 ELSE 0 END),0) AS active,COALESCE(SUM(CASE WHEN q.friend_id IS NOT NULL THEN 1 ELSE 0 END),0) AS qualified FROM users u LEFT JOIN user_activity v ON v.user_id=u.id LEFT JOIN referral_qualifications q ON q.friend_id=u.id WHERE u.referrer_id=? AND u.kind='telegram'`).get(this.s.now()-DAY,uid);
 return {...counts,inactive:counts.total-counts.active,pending:counts.total-counts.qualified};
 }
 async team(actor,p){admin(actor);const uid=p.get('id'),offset=page(p),filter=p.get('filter')||'all';if(!uid||uid.length>100||!['all','active','inactive'].includes(filter))throw new HttpError(400,'Invalid team request.');
 if(!await this.db.prepare("SELECT id FROM users WHERE id=? AND kind='telegram'").get(uid))throw new HttpError(404,'User not found.');
 const threshold=this.s.now()-DAY,counts=await this.teamCounts(uid);
 const rows=await this.db.prepare(`SELECT u.id,u.name,a.username,a.full_name AS fullName,a.public_id AS publicId,u.created_at AS joined,COALESCE(v.last_seen,u.created_at) AS lastSeen,q.qualified_at AS qualifiedAt FROM users u LEFT JOIN accounts a ON a.user_id=u.id LEFT JOIN user_activity v ON v.user_id=u.id LEFT JOIN referral_qualifications q ON q.friend_id=u.id WHERE u.referrer_id=? AND u.kind='telegram' ${filter==='active'?'AND COALESCE(v.last_seen,u.created_at)>?':filter==='inactive'?'AND COALESCE(v.last_seen,u.created_at)<=?':''} ORDER BY u.created_at DESC,u.id LIMIT 31 OFFSET ?`).all(uid,...(filter==='all'?[]:[threshold]),offset);
 const earnings=await this.db.prepare("SELECT COALESCE(SUM(CASE WHEN type='referral' THEN points ELSE 0 END),0) AS bonus,COALESCE(SUM(CASE WHEN type='referral_share' THEN points ELSE 0 END),0) AS share,COALESCE(SUM(CASE WHEN type='referral_spin_daily' THEN points ELSE 0 END),0) AS spin_bonus FROM ledger WHERE user_id=?").get(uid);
 return {counts,earnings,filter,members:rows.slice(0,30).map(r=>({...r,displayName:displayName(r),active:r.lastSeen>threshold})),nextOffset:rows.length>30?offset+30:null};
 }
 async detail(actor,p){admin(actor);const uid=p.get('id'),offset=page(p),until=Number(p.get('until')||this.s.now());if(!uid||uid.length>100||!Number.isSafeInteger(until)||until<0||until>this.s.now())throw new HttpError(400,'Invalid history request.');
 const today=new Date(this.s.now()).toISOString().slice(0,10),to=p.get('to')||today,from=p.get('from')||to;
 const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(Date.parse(d)).toISOString().slice(0,10)===d;
 if(!valid(from)||!valid(to)||from>to||to>today)throw new HttpError(400,'Choose a valid date range ending today or earlier.');
 const start=Date.parse(from),end=Math.min(until,Date.parse(to)+DAY-1);
 const user=await this.db.prepare(`SELECT u.id,u.name,u.telegram_id AS telegramId,u.created_at AS joined,u.referrer_id AS referrerId,a.username,a.public_id AS publicId,a.full_name AS fullName,a.email,a.twitter,a.completed_at AS onboarded,v.last_seen AS lastSeen FROM users u LEFT JOIN accounts a ON a.user_id=u.id LEFT JOIN user_activity v ON v.user_id=u.id WHERE u.id=? AND u.kind='telegram'`).get(uid);if(!user)throw new HttpError(404,'User not found.');
 const cutoff=this.s.now()-90*DAY;
 const rows=await this.db.prepare(`SELECT * FROM (
 SELECT id AS entry,created_at,'Request' AS category,method || ' ' || action AS action,status,ip,device,0 AS points FROM user_request_history WHERE user_id=? AND created_at>=?
 UNION ALL SELECT 'reward:' || event_key,created_at,'Reward',type,200,NULL,'',points FROM ledger WHERE user_id=?
 UNION ALL SELECT 'task:' || id,created_at,'Task attempt',quest_id,CASE WHEN finished=1 THEN 200 ELSE 102 END,NULL,'',0 FROM attempts WHERE user_id=?
 UNION ALL SELECT 'ad:' || id,created_at,'Ad reward session',CASE WHEN completed_at IS NULL THEN 'Pending / expired' ELSE 'Completed' END,CASE WHEN completed_at IS NULL THEN 102 ELSE 200 END,NULL,'',0 FROM rewarded_ads WHERE user_id=?
 UNION ALL SELECT 'campaign:' || campaign_id,created_at,'Campaign completion',campaign_id,200,NULL,'',0 FROM market_completions WHERE user_id=?
 UNION ALL SELECT 'referral:' || friend_id,qualified_at,'Qualified referral',friend_id,200,NULL,'',0 FROM referral_qualifications WHERE referrer_id=?
 UNION ALL SELECT 'redemption:' || id,created_at,'Reward redemption',status,200,NULL,'',0 FROM market_redemptions WHERE user_id=?
 UNION ALL SELECT 'bug:' || id,created_at,'Bug report',title,200,NULL,'',0 FROM bug_reports WHERE user_id=?
 UNION ALL SELECT 'visit:' || day,visited_at,'Daily visit',day,200,NULL,'',0 FROM market_visits WHERE user_id=?
 ) h WHERE created_at>=? AND created_at<=? ORDER BY created_at DESC,entry DESC LIMIT 51 OFFSET ?`).all(uid,cutoff,uid,uid,uid,uid,uid,uid,uid,uid,start,end,offset);
 const ips=await this.db.prepare('SELECT ip,MIN(created_at) AS firstSeen,MAX(created_at) AS lastSeen,COUNT(*) AS requests FROM user_request_history WHERE user_id=? AND created_at>=? AND created_at<=? AND ip IS NOT NULL GROUP BY ip ORDER BY MAX(created_at) DESC LIMIT 50').all(uid,Math.max(cutoff,start),end);
 const wallet=await this.db.prepare('SELECT friendly_address AS address,network,verified_at AS verifiedAt FROM wallets WHERE user_id=?').get(uid)||null;
 const rewards=await this.db.prepare('SELECT type,COUNT(*) AS awards,SUM(points) AS points FROM ledger WHERE user_id=? AND created_at>=? AND created_at<=? GROUP BY type').all(uid,start,end);
 await this.market.audit(actor,'user_history_viewed',uid);
 return {from,to,user:{...user,displayName:displayName(user)},wallet,rewards,ips,history:rows.slice(0,50),nextOffset:rows.length>50?offset+50:null,until,retentionDays:90,notes:'Activity records describe explicit server actions and failures, not every screen tap. Successful background polling is excluded from new request history. Request and IP history begins when tracking was enabled and covers the last 90 days. Older saved rewards, task attempts and daily visits remain available. IP addresses may be shared or change; they do not prove identity or location. Duplicate reward-session and request entries describe different events, not extra rewards.'};
 }
}
