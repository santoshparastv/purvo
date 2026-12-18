import {displayName} from './notification-name.js';
import {socialStatus,socialTasks} from './social-tasks.js';
import {HttpError} from './auth.js';
export const CHALLENGE = Object.freeze({id:'pruvo-2026',name:'Pruvo Challenge',start:Date.parse('2026-11-30T00:00:00Z'),enrollmentEnd:Date.parse('2026-12-10T18:30:00Z'),end:Date.parse('2026-12-17T18:30:00Z'),pool:10000,reward:1});
const admin=a=>{if(a?.role!=='admin')throw new HttpError(403,'Admin access required.');};
export class Challenge {
 constructor(store){this.s=store;this.db=store.db;}
 async initialize(){await this.s.tx(async()=>{await this.db.exec(`
 CREATE TABLE IF NOT EXISTS challenge_interest(campaign TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),created_at BIGINT NOT NULL,PRIMARY KEY(campaign,user_id));
 CREATE TABLE IF NOT EXISTS challenge_entries(campaign TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),joined_at BIGINT NOT NULL,PRIMARY KEY(campaign,user_id));
 CREATE TABLE IF NOT EXISTS challenge_partner(campaign TEXT PRIMARY KEY,title TEXT NOT NULL,url TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS challenge_signups(campaign TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),code TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','verified','rejected')),submitted_at BIGINT NOT NULL,reviewed_at BIGINT,note TEXT NOT NULL DEFAULT '',PRIMARY KEY(campaign,user_id),UNIQUE(campaign,code));
 CREATE INDEX IF NOT EXISTS challenge_entries_date ON challenge_entries(campaign,joined_at);
 CREATE TABLE IF NOT EXISTS challenge_reward_approvals(campaign TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),reward_ton INTEGER NOT NULL CHECK(reward_ton=1),reason TEXT NOT NULL,approved_at BIGINT NOT NULL,PRIMARY KEY(campaign,user_id));
 `);});}
 async interestStatus(uid){
  await this.s.requireOnboarding(uid);
  const saved=await this.db.prepare('SELECT created_at FROM challenge_interest WHERE campaign=? AND user_id=?').get(CHALLENGE.id,uid);
  const joined=!!await this.db.prepare('SELECT 1 FROM challenge_entries WHERE campaign=? AND user_id=?').get(CHALLENGE.id,uid);
  const day=new Date(this.s.now()).toISOString().slice(0,10);
  const daily=!!await this.db.prepare('SELECT 1 FROM ledger WHERE event_key=?').get(`daily:${uid}:${day}`);
  const social=await socialStatus(this.s,uid),pending=socialTasks.filter(t=>!social.completedSocialTaskIds.includes(t.id)).map(t=>({id:t.id,title:t.title}));
  return {joined,enrollmentClosed:this.s.now()>=CHALLENGE.enrollmentEnd,interested:!!saved,registeredAt:saved?.created_at||null,dailyComplete:daily,pendingSocial:pending,canRegister:this.s.now()<CHALLENGE.start&&daily&&!pending.length,opensAt:CHALLENGE.start,phase:this.s.now()<CHALLENGE.start?'upcoming':this.s.now()>=CHALLENGE.end?'ended':'active'};
 }
 async registerInterest(uid){
  await this.s.requireOnboarding(uid);
  await this.s.tx(async()=>{
   const user=await this.db.prepare('SELECT kind FROM users WHERE id=?').get(uid);if(user?.kind!=='telegram')throw new HttpError(403,'Open PRUVO in Telegram to register interest.');
   const state=await this.interestStatus(uid);if(state.interested)return;
   if(state.phase!=='upcoming')throw new HttpError(409,'Interest registration has closed. Open the challenge to continue.');
   if(!state.canRegister)throw new HttpError(409,'Complete today’s daily check-in and all social tasks before registering interest.');
   await this.db.prepare('INSERT INTO challenge_interest VALUES(?,?,?)').run(CHALLENGE.id,uid,this.s.now());
  });return this.interestStatus(uid);
 }
 async activity(uid){
  const rows=await this.db.prepare("SELECT type,event_key,created_at FROM ledger WHERE user_id=? AND created_at>=? AND created_at<? AND type IN ('daily','spin')").all(uid,CHALLENGE.start,CHALLENGE.end);
  const days=new Set(),spins=new Map();
  for(const row of rows){const day=new Date(Number(row.created_at)).toISOString().slice(0,10);if(row.type==='daily')days.add(day);else spins.set(day,(spins.get(day)||0)+1);}
  return {checkins:days.size,spins:[...spins.values()].reduce((a,b)=>a+b,0),spinDays:[...spins.values()].filter(n=>n>=5).length};
 }
 async status(uid){
  await this.s.requireOnboarding(uid);
  const now=this.s.now(),entry=await this.db.prepare('SELECT joined_at FROM challenge_entries WHERE campaign=? AND user_id=?').get(CHALLENGE.id,uid);
  const count=await this.db.prepare('SELECT COUNT(*) AS n FROM challenge_entries WHERE campaign=?').get(CHALLENGE.id);
  const partner=await this.db.prepare('SELECT title,url FROM challenge_partner WHERE campaign=?').get(CHALLENGE.id);
  const signup=await this.db.prepare('SELECT status,note FROM challenge_signups WHERE campaign=? AND user_id=?').get(CHALLENGE.id,uid);
  const own=await this.activity(uid);
  // Aggregate in SQL to avoid one query per referred member.
  const friends=await this.db.prepare(`SELECT u.id,u.name,a.full_name AS fullName,a.username,a.completed_at,
   (SELECT COUNT(*) FROM ledger l WHERE l.user_id=u.id AND l.type='daily' AND l.created_at>=? AND l.created_at<?) AS checkins,
   (SELECT COUNT(*) FROM ledger l WHERE l.user_id=u.id AND l.type='spin' AND l.created_at>=? AND l.created_at<?) AS spins,
   (SELECT status FROM challenge_signups s WHERE s.campaign=? AND s.user_id=u.id) AS partner_status
   FROM users u LEFT JOIN accounts a ON a.user_id=u.id WHERE u.referrer_id=? AND u.kind='telegram' AND u.created_at>=? AND u.created_at<?`).all(CHALLENGE.start,CHALLENGE.end,CHALLENGE.start,CHALLENGE.end,CHALLENGE.id,uid,CHALLENGE.start,CHALLENGE.end);
  const qualifies=f=>!!f.completed_at&&Number(f.completed_at)<CHALLENGE.end&&f.checkins>=3&&f.spins>=10;
  const qualified=friends.filter(qualifies).length;
  const approval=await this.db.prepare('SELECT reward_ton FROM challenge_reward_approvals WHERE campaign=? AND user_id=?').get(CHALLENGE.id,uid);
  const adminApproved=!!entry&&Number(entry.joined_at)<CHALLENGE.enrollmentEnd&&Number(approval?.reward_ton)===CHALLENGE.reward;
  const requirementsMet=!!entry&&Number(entry.joined_at)<CHALLENGE.enrollmentEnd&&(adminApproved||own.checkins>=7&&own.spinDays>=7&&friends.length>=5&&qualified>=3);
  return {...CHALLENGE,enrollmentClosed:now>=CHALLENGE.enrollmentEnd,interest:await this.interestStatus(uid),phase:now<CHALLENGE.start?'upcoming':now>=CHALLENGE.end?'ended':'active',joined:!!entry,remaining:Math.max(0,CHALLENGE.pool-Number(count.n)),progress:{...own,referrals:friends.length,qualified},partner:partner||null,signup:signup||null,requirementsMet,adminApproved,payoutReady:false,status:adminApproved?'Qualified · admin approved':requirementsMet?'Qualified':entry?(now>=CHALLENGE.end?'Challenge ended · requirements incomplete':'In progress'):'Not joined',friends:friends.slice(0,100).map(f=>({username:f.username||'Member',displayName:displayName(f),checkins:Number(f.checkins),spins:Number(f.spins),partner:f.partner_status||'required',qualified:qualifies(f)}))};
 }
 async join(uid){
  await this.s.requireOnboarding(uid);
  await this.s.tx(async()=>{
   if(await this.db.prepare('SELECT 1 FROM challenge_entries WHERE campaign=? AND user_id=?').get(CHALLENGE.id,uid))return;
   const now=this.s.now();if(now<CHALLENGE.start||now>=CHALLENGE.enrollmentEnd)throw new HttpError(409,'New registrations are closed. Only previously registered participants can complete the challenge.');
   const user=await this.db.prepare('SELECT kind FROM users WHERE id=?').get(uid);if(user?.kind!=='telegram')throw new HttpError(403,'Sign in through Telegram to join.');
   if(!await this.db.prepare('SELECT 1 FROM challenge_partner WHERE campaign=?').get(CHALLENGE.id))throw new HttpError(409,'Enrollment is not open yet. Please check back soon.');
   const count=await this.db.prepare('SELECT COUNT(*) AS n FROM challenge_entries WHERE campaign=?').get(CHALLENGE.id);
   if(Number(count.n)>=CHALLENGE.pool)throw new HttpError(409,'All 10,000 challenge places have been reserved.');
   await this.db.prepare('INSERT INTO challenge_entries VALUES(?,?,?)').run(CHALLENGE.id,uid,now);
  });
  return this.status(uid);
 }
 async submit(uid,data){
  await this.s.requireOnboarding(uid);
  if(this.s.now()<CHALLENGE.start||this.s.now()>=CHALLENGE.end)throw new HttpError(409,'Partner submissions open during the challenge dates.');
  const code=String(data.code||'').trim();if(!/^[A-Za-z0-9_-]{3,100}$/.test(code))throw new HttpError(400,'Enter your Partner referral code (3–100 letters, numbers, hyphens or underscores).');
  await this.s.tx(async()=>{
   if(!await this.db.prepare('SELECT 1 FROM challenge_partner WHERE campaign=?').get(CHALLENGE.id))throw new HttpError(409,'Partner signup is not available yet.');
   const current=await this.db.prepare('SELECT status FROM challenge_signups WHERE campaign=? AND user_id=?').get(CHALLENGE.id,uid);
   if(current?.status==='verified')throw new HttpError(409,'Your Partner signup is already verified.');
   const other=await this.db.prepare('SELECT user_id FROM challenge_signups WHERE campaign=? AND code=?').get(CHALLENGE.id,code);if(other&&other.user_id!==uid)throw new HttpError(409,'This code has already been submitted.');
   await this.db.prepare(`INSERT INTO challenge_signups(campaign,user_id,code,status,submitted_at) VALUES(?,?,?,'pending',?) ON CONFLICT(campaign,user_id) DO UPDATE SET code=excluded.code,status='pending',submitted_at=excluded.submitted_at,reviewed_at=NULL,note=''`).run(CHALLENGE.id,uid,code,this.s.now());
  });return this.status(uid);
 }
 async report(actor,params=new URLSearchParams()){
  admin(actor);
  const total=Number((await this.db.prepare('SELECT COUNT(*) AS n FROM challenge_entries WHERE campaign=?').get(CHALLENGE.id)).n);
  const requested=Number(params.get('page')||1),page=Math.min(Math.max(1,Math.ceil(total/100)),Number.isSafeInteger(requested)&&requested>0?requested:1);
  const participants=await this.db.prepare('SELECT e.user_id,e.joined_at,a.username,a.full_name AS fullName,u.name,s.status AS partner_status FROM challenge_entries e JOIN users u ON u.id=e.user_id LEFT JOIN accounts a ON a.user_id=e.user_id LEFT JOIN challenge_signups s ON s.campaign=e.campaign AND s.user_id=e.user_id WHERE e.campaign=? ORDER BY e.joined_at DESC,e.user_id DESC LIMIT 100 OFFSET ?').all(CHALLENGE.id,(page-1)*100);
  const submissionCount=Number((await this.db.prepare('SELECT COUNT(*) AS n FROM challenge_signups WHERE campaign=?').get(CHALLENGE.id)).n);
  const requestedSubmission=Number(params.get('submissionsPage')||1),submissionPages=Math.max(1,Math.ceil(submissionCount/100)),submissionPage=Math.min(submissionPages,Number.isSafeInteger(requestedSubmission)&&requestedSubmission>0?requestedSubmission:1);
  return {submissionCount,submissionPage,submissionPages,participantCount:total,participantPage:page,participantPages:Math.max(1,Math.ceil(total/100)),participants,campaign:CHALLENGE,interestCount:Number((await this.db.prepare('SELECT COUNT(*) AS n FROM challenge_interest WHERE campaign=?').get(CHALLENGE.id)).n),interestedUsers:await this.db.prepare('SELECT i.user_id,i.created_at,a.username,a.full_name AS fullName,u.name FROM challenge_interest i JOIN users u ON u.id=i.user_id LEFT JOIN accounts a ON a.user_id=i.user_id WHERE i.campaign=? ORDER BY i.created_at DESC LIMIT 100').all(CHALLENGE.id),partner:await this.db.prepare('SELECT title,url FROM challenge_partner WHERE campaign=?').get(CHALLENGE.id)||null,payoutReady:false,submissions:await this.db.prepare('SELECT s.*,a.username,a.full_name AS fullName,u.name FROM challenge_signups s JOIN users u ON u.id=s.user_id LEFT JOIN accounts a ON a.user_id=s.user_id WHERE s.campaign=? ORDER BY s.submitted_at DESC,s.user_id DESC LIMIT 100 OFFSET ?').all(CHALLENGE.id,(submissionPage-1)*100)};}
 async configure(actor,data){admin(actor);const title=String(data.title||'').trim();let url;try{url=new URL(data.url);}catch{throw new HttpError(400,'Enter a valid HTTPS Partner URL.');}
  if(url.protocol!=='https:'||url.username||url.password||title.length<3||title.length>100||url.href.length>1000)throw new HttpError(400,'Enter a Partner name and HTTPS URL.');
  if(/(^|\.)wahoopredict\.com$/i.test(url.hostname))throw new HttpError(400,'Betting signup tasks are not supported.');
  await this.s.tx(async()=>{
   await this.db.prepare('INSERT INTO challenge_partner VALUES(?,?,?) ON CONFLICT(campaign) DO UPDATE SET title=excluded.title,url=excluded.url').run(CHALLENGE.id,title,url.href);
  });return this.report(actor);
 }
 async review(actor,data){admin(actor);if(!['verified','rejected'].includes(data.status)||typeof data.note!=='string'||data.note.trim().length<10||data.note.length>500)throw new HttpError(400,'Provide a verification result and evidence reference (10–500 characters).');
  const r=await this.db.prepare("UPDATE challenge_signups SET status=?,note=?,reviewed_at=? WHERE campaign=? AND user_id=? AND status='pending'").run(data.status,data.note.trim(),this.s.now(),CHALLENGE.id,String(data.userId));if(!r.changes)throw new HttpError(409,'Submission is no longer pending.');return this.report(actor);
 }
}
