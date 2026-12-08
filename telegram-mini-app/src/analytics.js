import {HttpError} from './auth.js';
const DAY=86400000;
const iso=t=>new Date(t).toISOString().slice(0,10);
export class Analytics {
  constructor(store){this.store=store;this.cache=new Map();}
  async initialize(){
    await this.store.db.exec(`CREATE INDEX IF NOT EXISTS analytics_visits_day ON market_visits(day,user_id);
      CREATE INDEX IF NOT EXISTS analytics_ledger_date ON ledger(created_at,type);
      CREATE INDEX IF NOT EXISTS analytics_users_date ON users(kind,created_at);
      CREATE INDEX IF NOT EXISTS analytics_attempts_date ON attempts(created_at,quest_id);
      CREATE INDEX IF NOT EXISTS analytics_ads_date ON rewarded_ads(created_at);
      CREATE INDEX IF NOT EXISTS analytics_referrals_date ON referral_qualifications(qualified_at);`);
  }
  async report(actor,params=new URLSearchParams()){
    if(actor?.role!=='admin')throw new HttpError(403,'Admin access required.');
    const now=this.store.now(),today=iso(now),to=params.get('to')||today,from=params.get('from')||to;
    const valid=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&iso(Date.parse(s))===s;
    if(!valid(from)||!valid(to)||from>to||to>today||Date.parse(to)-Date.parse(from)>89*DAY)throw new HttpError(400,'Choose a valid date range of up to 90 days, ending today or earlier.');
    const key=from+to,cached=this.cache.get(key);if(cached&&now-cached.at<60000)return cached.data;
    const start=Date.parse(from),end=Math.min(Date.parse(to)+DAY,now+1),db=this.store.db;
    const one=(q,...args)=>db.prepare(q).get(...args),all=(q,...args)=>db.prepare(q).all(...args);
    const user="u.kind='telegram'";
    const base=await one(`SELECT COUNT(*) AS total,COALESCE(SUM(CASE WHEN a.completed_at IS NOT NULL THEN 1 ELSE 0 END),0) AS onboarded,COALESCE(SUM(CASE WHEN u.referrer_id IS NOT NULL THEN 1 ELSE 0 END),0) AS referred FROM users u LEFT JOIN accounts a ON a.user_id=u.id WHERE ${user}`);
    const active=async(days)=> (await one(`SELECT COUNT(DISTINCT v.user_id) AS n FROM market_visits v JOIN users u ON u.id=v.user_id WHERE ${user} AND v.day>=? AND v.day<=?`,iso(Date.parse(to)-(days-1)*DAY),to)).n;
    const activity={dau:await active(1),wau:await active(7),mau:await active(30)};
    const daily=await all(`SELECT v.day,COUNT(*) AS active,COALESCE(SUM(CASE WHEN CAST(u.created_at/86400000 AS BIGINT)=CAST(v.visited_at/86400000 AS BIGINT) THEN 1 ELSE 0 END),0) AS newActive FROM market_visits v JOIN users u ON u.id=v.user_id WHERE ${user} AND v.day>=? AND v.day<=? GROUP BY v.day ORDER BY v.day`,from,to);
    const joined=await all(`SELECT CAST(u.created_at/86400000 AS BIGINT) AS bucket,COUNT(*) AS joined FROM users u WHERE ${user} AND u.created_at>=? AND u.created_at<? GROUP BY CAST(u.created_at/86400000 AS BIGINT)`,start,end);
    const rewards=await all(`SELECT l.type,COUNT(*) AS awards,COUNT(DISTINCT l.user_id) AS users,COALESCE(SUM(l.points),0) AS points FROM ledger l JOIN users u ON u.id=l.user_id WHERE ${user} AND l.created_at>=? AND l.created_at<? GROUP BY l.type ORDER BY SUM(l.points) DESC`,start,end);
    const spins=await one(`SELECT COUNT(*) AS total,COUNT(DISTINCT s.user_id) AS players,COALESCE(SUM(CASE WHEN s.slot=1 THEN 1 ELSE 0 END),0) AS free,COALESCE(SUM(CASE WHEN s.slot>1 THEN 1 ELSE 0 END),0) AS adSpins,COALESCE(SUM(CASE WHEN s.slot=5 THEN 1 ELSE 0 END),0) AS fullDays FROM spin_claims s JOIN users u ON u.id=s.user_id WHERE ${user} AND s.day>=? AND s.day<=?`,from,to);
    const ads=await one(`SELECT COUNT(*) AS sessions,COALESCE(SUM(CASE WHEN a.completed_at IS NOT NULL THEN 1 ELSE 0 END),0) AS completed,COALESCE(SUM(a.used),0) AS used FROM rewarded_ads a JOIN users u ON u.id=a.user_id WHERE ${user} AND a.created_at>=? AND a.created_at<?`,start,end);
    const tasks=await all(`SELECT a.quest_id AS task,COUNT(*) AS attempts,COUNT(DISTINCT a.user_id) AS users,COALESCE(SUM(a.finished),0) AS finished FROM attempts a JOIN users u ON u.id=a.user_id WHERE ${user} AND a.created_at>=? AND a.created_at<? GROUP BY a.quest_id`,start,end);
    const sponsors=await all(`SELECT c.title AS task,COUNT(*) AS completions,COALESCE(SUM(m.reward),0) AS points FROM market_completions m JOIN users u ON u.id=m.user_id JOIN market_campaigns c ON c.id=m.campaign_id WHERE ${user} AND m.created_at>=? AND m.created_at<? GROUP BY c.id,c.title`,start,end);
    const referrals=await one(`SELECT COUNT(*) AS qualified,COUNT(DISTINCT q.referrer_id) AS referrers,COALESCE(SUM(q.bonus_points),0) AS bonus FROM referral_qualifications q JOIN users u ON u.id=q.friend_id WHERE ${user} AND q.qualified_at>=? AND q.qualified_at<?`,start,end);
    const topReferrers=await all(`SELECT COALESCE(a.username,u.name) AS name,COUNT(*) AS qualified FROM referral_qualifications q JOIN users u ON u.id=q.referrer_id LEFT JOIN accounts a ON a.user_id=u.id WHERE ${user} AND q.qualified_at>=? AND q.qualified_at<? GROUP BY u.id,u.name,a.username ORDER BY COUNT(*) DESC,u.id LIMIT 20`,start,end);
    const wallets=(await one(`SELECT COUNT(*) AS n FROM wallets w JOIN users u ON u.id=w.user_id WHERE ${user}`)).n;
    const coverage=(await one(`SELECT MIN(v.day) AS firstDay FROM market_visits v JOIN users u ON u.id=v.user_id WHERE ${user}`)).firstDay;
    const retention=[];
    for(const days of [1,7,30]){
      const eligibleEnd=Math.min(end,Math.floor(end/DAY)*DAY-days*DAY);
      const row=await one(`SELECT COUNT(*) AS eligible,COALESCE(SUM(CASE WHEN EXISTS(SELECT 1 FROM market_visits v WHERE v.user_id=u.id AND v.visited_at >= CAST(u.created_at/86400000 AS BIGINT)*86400000+? AND v.visited_at < CAST(u.created_at/86400000 AS BIGINT)*86400000+?) THEN 1 ELSE 0 END),0) AS returned FROM users u WHERE ${user} AND u.created_at>=? AND u.created_at<?`,days*DAY,(days+1)*DAY,start,eligibleEnd);
      retention.push({day:days,...row,percent:row.eligible?Math.round(row.returned/row.eligible*1000)/10:null});
    }
    const timeline=[];for(let t=start;t<end;t+=DAY){const day=iso(t),v=daily.find(r=>r.day===day);timeline.push({day,active:v?.active||0,newActive:v?.newActive||0,returning:(v?.active||0)-(v?.newActive||0),joined:joined.find(r=>Number(r.bucket)===t/DAY)?.joined||0});}
    const data={generatedAt:now,from,to,timezone:'UTC',coverage,base,activity,timeline,rewards,spins,ads,tasks,sponsors,referrals,topReferrers,wallets,retention,notes:['Active users are unique authenticated Telegram users with a recorded app visit. Test accounts are excluded.','DAU, WAU and MAU end on the selected end date. User base and wallet totals are current snapshots.','Retention measures a visit on the exact UTC day after signup; only fully elapsed days are eligible. Historical visits may be incomplete.','Ad sessions are server-created reward sessions, not impressions. Revenue, fill rate, skips and client failures are unavailable.','Task finished counts include unsuccessful attempts. Reward awards are shown separately.','Daily visits do not measure session duration. Bot-only starts and technical error reports are not tracked here.']};
    if(this.cache.size>=10)this.cache.clear();this.cache.set(key,{at:now,data});return data;
  }
}
