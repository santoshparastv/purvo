import * as partners from './partners.js';
import {rewardPolicy,validatePolicy} from './reward-policy.js';
import {quests} from './content.js';
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {digest,HttpError} from './auth.js';
const fail=(status,message)=>{throw new HttpError(status,message);};
const str=(v,min,max)=>{if(typeof v!=='string'||v.trim().length<min||v.trim().length>max)fail(400,`Enter text between ${min} and ${max} characters.`);return v.trim();};
const num=(v,min,max)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail(400,`Enter a whole number between ${min} and ${max}.`);return v;};
const key=v=>{if(typeof v!=='string'||!/^[a-zA-Z0-9_-]{16,80}$/.test(v))fail(400,'Invalid request identifier.');return v;};
const admin=a=>{if(a?.role!=='admin')fail(403,'Admin access required.');};
const brand=a=>{if(a?.role!=='brand')fail(403,'Brand access required.');};
const day=ms=>new Date(ms).toISOString().slice(0,10);
export class Market {
 constructor(store,adminKey=''){this.s=store;this.db=store.db;this.adminKey=adminKey;if(adminKey&&adminKey.length<32)throw Error('PORTAL_ADMIN_KEY must contain at least 32 characters.');}
 async audit(a,action,target){await this.db.prepare('INSERT INTO market_audit VALUES(?,?,?,?,?)').run(randomUUID(),a.role==='admin'?'admin':a.brand_id,action,target,this.s.now());}
 async signup(d){return partners.signup(this,d);}
 async signin(d){return partners.signin(this,d);}
 async recover(d){return partners.recover(this,d);}
 async project(a,d){return partners.project(this,a,d);}
 async login(value){
  if(typeof value!=='string'||value.length>200)fail(401,'Access code is invalid or expired.');
  return this.s.tx(async()=>{
   const hash=digest(value),isAdmin=!(this.adminAuth&&await this.adminAuth.account())&&!!this.adminKey&&timingSafeEqual(Buffer.from(hash,'hex'),Buffer.from(digest(this.adminKey),'hex'));
   let brandId=null;
   if(!isAdmin){const invite=await this.db.prepare('SELECT i.brand_id FROM market_invites i JOIN market_brands b ON b.id=i.brand_id WHERE i.hash=? AND i.expires_at>? AND b.disabled=0').get(hash,this.s.now());if(!invite)fail(401,'Access code is invalid or expired.');brandId=invite.brand_id;await this.db.prepare('DELETE FROM market_invites WHERE hash=?').run(hash);}
   const token=randomBytes(32).toString('base64url');
   await this.db.prepare('INSERT INTO market_sessions VALUES(?,?,?,?,?)').run(digest(token),isAdmin?'admin':'brand',brandId,isAdmin?hash:null,this.s.now()+86400000);
   return token;
  });
 }
 async auth(token){
  if(typeof token!=='string'||token.length>100)return null;
  const a=await this.db.prepare('SELECT role,brand_id,admin_hash FROM market_sessions WHERE hash=? AND expires_at>?').get(digest(token),this.s.now());
  if(a?.role==='admin'){const account=this.adminAuth&&await this.adminAuth.account();if(account)return a.admin_hash===account.session_version?{...a,must_change:!!account.must_change}:null;return this.adminKey&&a.admin_hash===digest(this.adminKey)?a:null;}
  if(a?.role==='brand'){const b=await this.db.prepare('SELECT name FROM market_brands WHERE id=? AND disabled=0').get(a.brand_id);return b?{...a,name:b.name}:null;}return null;
 }
 async updateRewards(a,d){
  admin(a);
  const settings=validatePolicy(d.settings);
  return this.s.tx(async()=>{
   const current=await rewardPolicy(this.s);
   if(!Number.isSafeInteger(d.revision)||d.revision!==current.revision)fail(409,'Reward settings changed. Refresh before saving again.');
   const revision=current.revision+1;
   await this.db.prepare('INSERT INTO reward_policy(id,revision,settings,updated_at) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,settings=excluded.settings,updated_at=excluded.updated_at').run(revision,JSON.stringify(settings),this.s.now());
   await this.audit(a,'reward_settings_updated',JSON.stringify({revision,before:current,after:settings}));
   return {ok:true,revision};
  });
 }
 async createTask(a,d){
  admin(a);
  return this.s.tx(async()=>{
   const brandId='pruvo-internal';
   await this.db.prepare('INSERT OR IGNORE INTO market_brands(id,name,created_at) VALUES(?,?,?)').run(brandId,'PRUVO',this.s.now());
   const result=await this.createCampaign({role:'brand',brand_id:brandId},d);
   // Retrying a publish request must not reactivate a task subsequently paused by an admin.
   const task=await this.db.prepare('SELECT status FROM market_campaigns WHERE id=?').get(result.id);
   if(task.status==='review'){
    await this.db.prepare("UPDATE market_campaigns SET status='active' WHERE id=?").run(result.id);
    await this.audit(a,'task_published',result.id);
   }
   return result;
  });
 }
 async updateTaskReward(a,d){
  admin(a);
  const id=str(d.id,1,80),reward=num(d.reward,1,10000),budget=num(d.budget,reward,10000000);
  return this.s.tx(async()=>{
   const task=await this.db.prepare('SELECT reward,budget FROM market_campaigns WHERE id=?').get(id);
   if(!task)fail(404,'Task not found.');
   if(task.reward!==d.expectedReward||task.budget!==d.expectedBudget)fail(409,'Task rewards changed. Refresh before saving.');
   const spent=await this.db.prepare('SELECT COALESCE(SUM(reward),0) AS total FROM market_completions WHERE campaign_id=?').get(id);
   if(budget<spent.total)fail(400,'Budget cannot be lower than rewards already awarded.');
   await this.db.prepare('UPDATE market_campaigns SET reward=?,budget=? WHERE id=?').run(reward,budget,id);
   await this.audit(a,'task_reward_updated',JSON.stringify({id,before:task,after:{reward,budget}}));
   return {ok:true};
  });
 }
 async invite(a,d){admin(a);return this.s.tx(async()=>{
  let id=d.brandId;
  if(id){if(!await this.db.prepare('SELECT id FROM market_brands WHERE id=? AND disabled=0').get(str(id,1,80)))fail(404,'Brand not found.');}
  else{id=randomUUID();await this.db.prepare('INSERT INTO market_brands(id,name,created_at) VALUES(?,?,?)').run(id,str(d.name,2,80),this.s.now());}
  const code=randomBytes(32).toString('base64url');await this.db.prepare('INSERT INTO market_invites VALUES(?,?,?)').run(digest(code),id,this.s.now()+86400000);await this.audit(a,'brand_invite',id);return {brandId:id,code,expiresInHours:24};
 });}
 async disableBrand(a,d){admin(a);const id=str(d.id,1,80);return this.s.tx(async()=>{await this.db.prepare('UPDATE market_brands SET disabled=1 WHERE id=?').run(id);await this.db.prepare("UPDATE market_campaigns SET status='paused' WHERE brand_id=? AND status='active'").run(id);await this.audit(a,'brand_disabled',id);return {ok:true};});}
 async createCampaign(a,d){brand(a);return this.s.tx(async()=>{
  if(await this.db.prepare('SELECT brand_id FROM partner_accounts WHERE brand_id=?').get(a.brand_id) && !await this.db.prepare('SELECT brand_id FROM partner_projects WHERE brand_id=?').get(a.brand_id))fail(409,'Complete your project profile before creating a campaign.');
  const requestKey=key(d.requestKey),existing=await this.db.prepare('SELECT id FROM market_campaigns WHERE brand_id=? AND request_key=?').get(a.brand_id,requestKey);if(existing)return existing;
  const title=str(d.title,3,90),lesson=str(d.lesson,40,2500),question=str(d.question,8,250),options=d.options;
  if(!Array.isArray(options)||options.length!==3)fail(400,'Provide three answer options.');const choices=options.map(x=>str(x,1,150));if(new Set(choices).size!==3)fail(400,'Answer options must differ.');
  const correct=num(d.correct,0,2),reward=num(d.reward,1,10000),budget=num(d.budget,reward,10000000);let url;
  try{url=new URL(d.url);if(url.protocol!=='https:'||url.username||url.password)throw Error();}catch{fail(400,'Use a public HTTPS product URL.');}
  const id=randomUUID();await this.db.prepare('INSERT INTO market_campaigns(id,brand_id,request_key,title,lesson,url,question,options,correct,reward,budget,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,a.brand_id,requestKey,title,lesson,url.href,question,JSON.stringify(choices),correct,reward,budget,'review',this.s.now());await this.audit(a,'campaign_submitted',id);return {id};
 });}
 async reviewCampaign(a,d){admin(a);const id=str(d.id,1,80);if(!['active','rejected','paused'].includes(d.status))fail(400,'Choose an allowed status.');return this.s.tx(async()=>{
  const c=await this.db.prepare('SELECT * FROM market_campaigns WHERE id=?').get(id);if(!c)fail(404,'Campaign not found.');
  const b=await this.db.prepare('SELECT disabled FROM market_brands WHERE id=?').get(c.brand_id);if(d.status==='active'&&b.disabled)fail(409,'Brand access is disabled.');
  const paid=num(d.paidCents,0,100000000);const note=typeof d.note==='string'?d.note.trim():'';if(note.length>500)fail(400,'Review note is too long.');
  await this.db.prepare('UPDATE market_campaigns SET status=?,review_note=?,paid_cents=? WHERE id=?').run(d.status,note,paid,id);await this.audit(a,'campaign_'+d.status,id);return {ok:true};
 });}
 async pauseCampaign(a,d){brand(a);return this.s.tx(async()=>{const id=str(d.id,1,80);const c=await this.db.prepare('SELECT id FROM market_campaigns WHERE id=? AND brand_id=?').get(id,a.brand_id);if(!c)fail(404,'Campaign not found.');await this.db.prepare("UPDATE market_campaigns SET status='paused' WHERE id=?").run(id);await this.audit(a,'campaign_paused',id);return {ok:true};});}
 async visit(uid){await this.db.prepare('INSERT OR IGNORE INTO market_visits VALUES(?,?,?)').run(uid,day(this.s.now()),this.s.now());}
 async dashboard(a){
  if(!a)fail(401,'Sign in to continue.');
  const campaigns=await this.db.prepare(`SELECT c.*,b.name AS brandName FROM market_campaigns c JOIN market_brands b ON b.id=c.brand_id ${a.role==='brand'?'WHERE c.brand_id=?':''} ORDER BY c.created_at DESC LIMIT 100`).all(...(a.role==='brand'?[a.brand_id]:[]));
  for(const c of campaigns){c.options=JSON.parse(c.options);const stats=await this.db.prepare('SELECT COUNT(*) AS completed,COALESCE(SUM(reward),0) AS awarded FROM market_completions WHERE campaign_id=?').get(c.id);const started=await this.db.prepare('SELECT COUNT(DISTINCT user_id) AS started FROM market_attempts WHERE campaign_id=?').get(c.id);Object.assign(c,stats,started);c.remaining=c.budget-stats.awarded;c.costPerCompletion=stats.completed?c.paid_cents/100/stats.completed:null;
   for(const days of [7,30]){const start=days*86400000,end=(days+1)*86400000;const cohort=await this.db.prepare('SELECT COUNT(*) AS eligible,COALESCE(SUM(CASE WHEN EXISTS(SELECT 1 FROM market_visits v WHERE v.user_id=m.user_id AND v.visited_at>=m.created_at+? AND v.visited_at<m.created_at+?) THEN 1 ELSE 0 END),0) AS returned FROM market_completions m WHERE m.campaign_id=? AND m.created_at+?<=?').get(start,end,c.id,end,this.s.now());c['d'+days]=cohort;}
}
  const result={role:a.role,name:a.name||'PRUVO',campaigns};
  if(a.role==='brand'){
   result.googleLinked=Boolean(await this.db.prepare('SELECT subject FROM partner_google WHERE brand_id=?').get(a.brand_id));
   result.account=await this.db.prepare('SELECT email,contact_name FROM partner_accounts WHERE brand_id=?').get(a.brand_id)||null;
   result.project=await this.db.prepare('SELECT website,category,description,goal FROM partner_projects WHERE brand_id=?').get(a.brand_id)||null;
  }
  if(a.role==='admin'){
   result.rewardPolicy=await rewardPolicy(this.s);
   result.builtinTasks=quests.map(({id,title})=>({id,title}));
   result.brands=await this.db.prepare('SELECT id,name,disabled FROM market_brands ORDER BY created_at DESC LIMIT 100').all();
   result.offers=await this.db.prepare('SELECT * FROM market_offers ORDER BY created_at DESC LIMIT 100').all();
   result.redemptions=await this.db.prepare('SELECT r.*,o.title,a.username,a.full_name AS fullName,u.name FROM market_redemptions r JOIN users u ON u.id=r.user_id JOIN market_offers o ON o.id=r.offer_id JOIN accounts a ON a.user_id=r.user_id ORDER BY r.created_at DESC LIMIT 100').all();
   result.audit=await this.db.prepare('SELECT action,target,created_at FROM market_audit ORDER BY created_at DESC LIMIT 30').all();
  }return result;
 }
 async campaigns(uid){await this.s.requireOnboarding(uid);return this.db.prepare("SELECT c.id,c.title,c.lesson,c.url,c.reward,c.budget,b.name AS brandName,(SELECT COUNT(*) FROM market_completions m WHERE m.campaign_id=c.id AND m.user_id=?) AS completed FROM market_campaigns c JOIN market_brands b ON b.id=c.brand_id WHERE c.status='active' AND b.disabled=0 AND c.budget-c.reward>=(SELECT COALESCE(SUM(m.reward),0) FROM market_completions m WHERE m.campaign_id=c.id) ORDER BY c.created_at DESC LIMIT 100").all(uid);}
 async active(id){const c=await this.db.prepare("SELECT c.* FROM market_campaigns c JOIN market_brands b ON b.id=c.brand_id WHERE c.id=? AND c.status='active' AND b.disabled=0").get(str(id,1,80));if(!c)fail(404,'This campaign is unavailable.');const spent=await this.db.prepare('SELECT COALESCE(SUM(reward),0) AS total FROM market_completions WHERE campaign_id=?').get(id);if(spent.total+c.reward>c.budget)fail(409,'Campaign rewards are fully claimed.');return c;}
 async start(uid,d){await this.s.requireOnboarding(uid);return this.s.tx(async()=>{
  const c=await this.active(d.id);if(await this.db.prepare('SELECT 1 FROM market_completions WHERE campaign_id=? AND user_id=?').get(c.id,uid))fail(409,'You already earned this reward.');
  let attempt=await this.db.prepare('SELECT id FROM market_attempts WHERE campaign_id=? AND user_id=? AND finished=0 AND expires_at>?').get(c.id,uid,this.s.now());
  if(!attempt){const n=await this.db.prepare('SELECT COUNT(*) AS count FROM market_attempts WHERE campaign_id=? AND user_id=? AND day=?').get(c.id,uid,day(this.s.now()));if(n.count>=3)fail(429,'Three attempts used today. Try again tomorrow.');attempt={id:randomUUID()};await this.db.prepare('INSERT INTO market_attempts(id,campaign_id,user_id,day,created_at,expires_at) VALUES(?,?,?,?,?,?)').run(attempt.id,c.id,uid,day(this.s.now()),this.s.now(),this.s.now()+600000);}
  return {attemptId:attempt.id,question:c.question,options:JSON.parse(c.options),reward:c.reward};
 });}
 async answer(uid,d){await this.s.requireOnboarding(uid);return this.s.tx(async()=>{
  const attempt=await this.db.prepare('SELECT * FROM market_attempts WHERE id=? AND user_id=?').get(str(d.attemptId,1,80),uid);if(!attempt)fail(404,'Attempt not found.');
  const saved=await this.db.prepare('SELECT reward FROM market_completions WHERE campaign_id=? AND user_id=?').get(attempt.campaign_id,uid);if(saved)return {passed:true,awarded:false,reward:saved.reward};
  if(attempt.finished||attempt.expires_at<=this.s.now())fail(409,'Attempt ended. Start again.');const c=await this.active(attempt.campaign_id);const answer=num(d.answer,0,2);
  await this.db.prepare('UPDATE market_attempts SET finished=1 WHERE id=?').run(attempt.id);if(answer!==c.correct)return {passed:false,awarded:false};
  await this.db.prepare('INSERT INTO market_completions VALUES(?,?,?,?)').run(c.id,uid,c.reward,this.s.now());await this.s.grant(uid,'campaign:'+c.id+':'+uid,'campaign',c.reward);return {passed:true,awarded:true,reward:c.reward};
 });}
 async createOffer(a,d){admin(a);const id=randomUUID();await this.s.tx(async()=>{await this.db.prepare('INSERT INTO market_offers VALUES(?,?,?,?,?,?,?,?)').run(id,str(d.title,3,90),str(d.description,10,1500),str(d.terms,10,1500),num(d.cost,1,1000000),num(d.stock,1,100000),'active',this.s.now());await this.audit(a,'offer_created',id);});return {id};}
 async pauseOffer(a,d){admin(a);await this.s.tx(async()=>{await this.db.prepare("UPDATE market_offers SET status='paused' WHERE id=?").run(str(d.id,1,80));await this.audit(a,'offer_paused',d.id);});return {ok:true};}
 async rewards(uid){await this.s.requireOnboarding(uid);return {offers:await this.db.prepare("SELECT o.*,(o.stock-(SELECT COUNT(*) FROM market_redemptions r WHERE r.offer_id=o.id AND r.status<>'cancelled')) AS available,(SELECT COUNT(*) FROM market_redemptions r WHERE r.offer_id=o.id AND r.user_id=?) AS claimed FROM market_offers o WHERE o.status='active' ORDER BY created_at DESC LIMIT 100").all(uid),redemptions:await this.db.prepare('SELECT r.id,r.offer_id,r.cost,r.status,r.delivery,r.created_at,o.title FROM market_redemptions r JOIN market_offers o ON o.id=r.offer_id WHERE r.user_id=? ORDER BY r.created_at DESC LIMIT 100').all(uid),balance:(await this.s.profile(uid)).points};}
 async redeem(uid,d){await this.s.requireOnboarding(uid);return this.s.tx(async()=>{
  const request=key(d.requestKey),offerId=str(d.id,1,80);let r=await this.db.prepare('SELECT * FROM market_redemptions WHERE user_id=? AND request_key=?').get(uid,request);if(r){if(r.offer_id!==offerId)fail(409,'Request already used.');return {id:r.id};}
  if(await this.db.prepare('SELECT 1 FROM market_redemptions WHERE user_id=? AND offer_id=?').get(uid,offerId))fail(409,'One redemption per account for this offer.');
  const o=await this.db.prepare("SELECT * FROM market_offers WHERE id=? AND status='active'").get(offerId);if(!o)fail(404,'Offer unavailable.');const count=await this.db.prepare("SELECT COUNT(*) AS count FROM market_redemptions WHERE offer_id=? AND status<>'cancelled'").get(o.id);if(count.count>=o.stock)fail(409,'This reward is sold out.');
  if((await this.s.profile(uid)).points<o.cost)fail(409,'Not enough tPRU.');r={id:randomUUID()};await this.db.prepare('INSERT INTO market_redemptions VALUES(?,?,?,?,?,?,?,?,?)').run(r.id,uid,o.id,request,o.cost,'pending','',this.s.now(),this.s.now());return r;
 });}
 async fulfill(a,d){admin(a);if(!['fulfilled','cancelled'].includes(d.status))fail(400,'Choose fulfilled or cancelled.');return this.s.tx(async()=>{
  const r=await this.db.prepare('SELECT * FROM market_redemptions WHERE id=?').get(str(d.id,1,80));if(!r)fail(404,'Redemption not found.');if(r.status===d.status)return {ok:true};if(r.status!=='pending')fail(409,'Redemption already resolved.');
  const delivery=str(d.delivery,3,1500);await this.db.prepare('UPDATE market_redemptions SET status=?,delivery=?,updated_at=? WHERE id=?').run(d.status,delivery,this.s.now(),r.id);await this.audit(a,'redemption_'+d.status,r.id);return {ok:true};
 });}
}
