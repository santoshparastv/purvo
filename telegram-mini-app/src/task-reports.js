import {HttpError} from './auth.js';
import {listSocialTasks} from './social-tasks.js';
import {displayName} from './notification-name.js';
import {CHALLENGE} from './challenge.js';
const DAY=86400000,iso=t=>new Date(t).toISOString().slice(0,10);

// Use authoritative persisted outcomes, not page views or HTTP requests.
const events=`
 SELECT 'social:' || SUBSTR(event_key,LENGTH('social:' || user_id || ':')+1) AS task_key,user_id,created_at AS occurred_at,'complete' AS event,points FROM ledger WHERE type='social'
 UNION ALL SELECT 'daily:checkin',user_id,created_at,'complete',points FROM ledger WHERE type='daily'
 UNION ALL SELECT 'daily:spin',user_id,created_at,'complete',points FROM ledger WHERE type='spin'
 UNION ALL SELECT 'social:' || task_id,user_id,started_at,'start',0 FROM social_task_starts
 UNION ALL SELECT 'partner:' || campaign_id,user_id,created_at,'start',0 FROM market_attempts
 UNION ALL SELECT 'partner:' || campaign_id,user_id,created_at,'complete',reward FROM market_completions
 UNION ALL SELECT 'challenge:join',user_id,joined_at,'complete',0 FROM challenge_entries WHERE campaign='${CHALLENGE.id}'
 UNION ALL SELECT 'challenge:partner',user_id,submitted_at,'start',0 FROM challenge_signups WHERE campaign='${CHALLENGE.id}'
 UNION ALL SELECT 'challenge:partner',user_id,reviewed_at,'complete',0 FROM challenge_signups WHERE campaign='${CHALLENGE.id}' AND status='verified' AND reviewed_at IS NOT NULL`;

export class TaskReports{
 constructor(store){this.s=store;}
 async initialize(){await this.s.db.exec(`CREATE INDEX IF NOT EXISTS report_social_starts_date ON social_task_starts(started_at,task_id);
 CREATE INDEX IF NOT EXISTS report_partner_attempts_date ON market_attempts(created_at,campaign_id);
 CREATE INDEX IF NOT EXISTS report_partner_completions_date ON market_completions(created_at,campaign_id);`);}
 async report(actor,params=new URLSearchParams()){
  if(actor?.role!=='admin')throw new HttpError(403,'Admin access required.');
  const now=this.s.now(),today=iso(now),to=params.get('to')||today,from=params.get('from')||(Number.isFinite(Date.parse(to))?iso(Date.parse(to)-6*DAY):'');
  const valid=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&iso(Date.parse(s))===s;
  if(!valid(from)||!valid(to)||from>to||to>today||Date.parse(to)-Date.parse(from)>89*DAY)throw new HttpError(400,'Choose a valid UTC range of up to 90 days ending today or earlier.');
  const start=Date.parse(from),dayStart=Date.parse(to),end=Math.min(dayStart+DAY,now+1),week=dayStart-6*DAY,month=dayStart-29*DAY;
  const db=this.s.db,all=(sql,...v)=>db.prepare(sql).all(...v),one=(sql,...v)=>db.prepare(sql).get(...v);
  const cte=`WITH events AS (SELECT e.* FROM (${events}) e JOIN users u ON u.id=e.user_id WHERE u.kind='telegram' AND e.occurred_at>=? AND e.occurred_at<?)`;
  const bounds=[Math.min(start,month),end];
  const measures=`COUNT(DISTINCT CASE WHEN event='complete' AND occurred_at>=? THEN user_id END) AS users,
   SUM(CASE WHEN event='complete' AND occurred_at>=? THEN 1 ELSE 0 END) AS completions,
   COALESCE(SUM(CASE WHEN event='complete' AND occurred_at>=? THEN points ELSE 0 END),0) AS points,
   COUNT(DISTINCT CASE WHEN event='start' AND occurred_at>=? THEN user_id END) AS starters,
   SUM(CASE WHEN event='start' AND occurred_at>=? THEN 1 ELSE 0 END) AS starts,
   COUNT(DISTINCT CASE WHEN event='complete' AND occurred_at>=? THEN user_id END) AS dau,
   COUNT(DISTINCT CASE WHEN event='complete' AND occurred_at>=? THEN user_id END) AS wau,
   COUNT(DISTINCT CASE WHEN event='complete' AND occurred_at>=? THEN user_id END) AS mau`;
  const measureArgs=[start,start,start,start,start,dayStart,week,month];
  const rows=await all(`${cte} SELECT task_key,${measures} FROM events GROUP BY task_key`,...bounds,...measureArgs);
  const catalog=[
   {id:'daily:checkin',title:'Daily check-in',type:'daily',active:true,startTracking:false},
   {id:'daily:spin',title:'Spin rewards',type:'spin',active:true,startTracking:false},
   ...(await listSocialTasks(this.s,true)).map(t=>({id:'social:'+t.id,title:t.title,type:'social',active:t.active===1,startTracking:true})),
   ...(await all('SELECT id,title,status FROM market_campaigns ORDER BY created_at,id')).map(t=>({id:'partner:'+t.id,title:t.title,type:'partner',active:t.status==='active',startTracking:true})),
   {id:'challenge:join',title:'TON Challenge enrollment',type:'challenge',active:now<CHALLENGE.end,startTracking:false},
   {id:'challenge:partner',title:'TON Challenge partner verification',type:'challenge',active:now<CHALLENGE.end,startTracking:true}
  ];
  for(const row of rows)if(!catalog.some(t=>t.id===row.task_key))catalog.push({id:row.task_key,title:row.task_key,type:row.task_key.split(':')[0],active:false,startTracking:true});
  const metricKeys=['users','completions','points','starters','starts','dau','wau','mau'];
  const numeric=r=>Object.fromEntries(metricKeys.map(k=>[k,Number(r?.[k]||0)]));
  const tasks=catalog.map(task=>({...task,...numeric(rows.find(r=>r.task_key===task.id))}));
  const selected=params.get('task')||'';
  if(selected&&!tasks.some(t=>t.id===selected))throw new HttpError(400,'Choose a task from this report.');
  const filter=selected?' AND task_key=?':'',filterArgs=selected?[selected]:[];
  const summary=numeric(await one(`${cte} SELECT ${measures} FROM events WHERE 1=1${filter}`,...bounds,...measureArgs,...filterArgs));
  const dailyRows=await all(`${cte} SELECT CAST(occurred_at/86400000 AS BIGINT) AS bucket,
   COUNT(DISTINCT CASE WHEN event='complete' THEN user_id END) AS users,
   SUM(CASE WHEN event='complete' THEN 1 ELSE 0 END) AS completions,
   COUNT(DISTINCT CASE WHEN event='start' THEN user_id END) AS starters,
   SUM(CASE WHEN event='start' THEN 1 ELSE 0 END) AS starts,
   COALESCE(SUM(CASE WHEN event='complete' THEN points ELSE 0 END),0) AS points
   FROM events WHERE occurred_at>=?${filter} GROUP BY CAST(occurred_at/86400000 AS BIGINT) ORDER BY bucket`,...bounds,start,...filterArgs);
  const daily=[];for(let t=start;t<end;t+=DAY){const row=dailyRows.find(r=>Number(r.bucket)===t/DAY);daily.push({day:iso(t),...Object.fromEntries(['users','completions','starters','starts','points'].map(k=>[k,Number(row?.[k]||0)]))});}
  let members=[],memberCount=0,page=1;
  const participantType=params.get('participants')||'completed';
  if(!['completed','started'].includes(participantType))throw new HttpError(400,'Choose completed or started participants.');
  if(selected){
   const event=participantType==='completed'?'complete':'start';
   memberCount=Number((await one(`${cte} SELECT COUNT(DISTINCT user_id) AS n FROM events WHERE task_key=? AND occurred_at>=? AND event=?`,...bounds,selected,start,event)).n);
   const requested=params.get('page')||'1';if(!/^\d+$/.test(requested)||!Number.isSafeInteger(Number(requested))||Number(requested)<1)throw new HttpError(400,'Choose a valid page.');
   page=Math.min(Number(requested),Math.max(1,Math.ceil(memberCount/50)));
   members=await all(`${cte} SELECT e.user_id,u.name,a.username,a.full_name,COUNT(*) AS actions,COALESCE(SUM(e.points),0) AS points,MIN(e.occurred_at) AS first_at,MAX(e.occurred_at) AS last_at
    FROM events e JOIN users u ON u.id=e.user_id LEFT JOIN accounts a ON a.user_id=u.id WHERE e.task_key=? AND e.occurred_at>=? AND e.event=?
    GROUP BY e.user_id,u.name,a.username,a.full_name ORDER BY MAX(e.occurred_at) DESC,e.user_id LIMIT 50 OFFSET ?`,...bounds,selected,start,event,(page-1)*50);
   members=members.map(r=>({...r,displayName:displayName(r)}));
  }
  return {generatedAt:now,from,to,timezone:'UTC',selected,summary,tasks,daily,members,memberCount,page,pages:Math.max(1,Math.ceil(memberCount/50)),participantType,notes:[
   'Task DAU / WAU / MAU count unique Telegram users completing that task on the selected end date / trailing 7 / trailing 30 UTC dates. These are task participants, not app visitors. Test accounts are excluded.',
   'Selected-period users are deduplicated across the whole date range. Do not add daily users or task-level users to calculate overall unique users. Each successful spin counts as one completion.',
   'Social starts are the first recorded open per user/task, not all clicks. Social completions are self-confirmed reward claims, not independently verified social actions. Partner starts are quiz attempts; completions are successful rewarded passes.',
   'Check-ins, spins and enrollment have no recorded start event. A dash means not tracked, not zero. Start/completion counts are event-date totals, not a same-cohort conversion funnel.',
   'Challenge partner completion is counted on its review date. Resubmitted codes retain only the latest submission; historical submission attempts cannot be reconstructed. Enrollment or verified signup alone does not mean all challenge requirements were met or TON paid.',
   'Task names/status are current; historical events retain stable task IDs. Paused/retired tasks remain visible for reporting. tPRU totals exclude TON payments and referral bonuses, which have separate reports.'
  ]};
 }
}
