import {reminderDay} from './checkin-reminders.js';

const DAY=86400000;
const date=ms=>new Date(ms).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const prefix=now=>'challenge-update:'+reminderDay(now)+':winter:';
const active=(campaign,s,now)=>campaign.enabled&&now>=s.start&&now<s.end;
const plural=(n,word)=>n+' '+word+(n===1?'':'s');

export function christmasMessage(s,person,progress,now,full){
 const left=Math.ceil((s.end-now)/DAY);
 const deadline=date(s.end-1)+' at 23:59 UTC';
 const prize=s.odds.cycle.at(-1)[0];
 const header='🎄 '+s.title;
 const footer='\n\nManage reminders in Settings → Telegram updates.';
 const bonus=person.partner&&!person.review?'\n🎁 Optional partner box · Up to '+s.odds.bonus.at(-1)[0]+' TON after verification.':'';
 const verification=person.zulti?'\n\nFor Zulti, submit your invite code, wait for admin approval, then tap Claim.':'';
 const referral=s.referrals?'\n👥 Earn a tPRU box for each qualified friend.':'';
 const make=(body,button,route='christmas')=>({text:header+'\n\n'+body+footer,button,route});
 if(person.joined==null){
  if(!s.registration||full||left<s.days)return null;
  const last=left===s.days?'Last chance to start your streak today!':'Your first day starts with a check-in!';
  return make(`🎁 ${last}\n\n${person.completed_at?'Join':'Complete your profile, then join'} and complete these steps for ${s.days} consecutive UTC days to unlock a Mystery Box worth up to ${prize} TON.\n\n☀️ Check in daily\n🎡 Complete ${plural(s.spins,'spin')} each day\n✅ Finish 1 social task each day${referral}${bonus}${verification}\n\n📅 Ends ${deadline}.`,'Join the challenge 🎄');
 }
 const {counts,cycles,streak,earned,maxCycles}=progress;
 const boxes=Number(person.boxes)+earned.length;
 const actions=[];
 const missing=Math.max(0,s.spins-counts.spin);
 const pending=person.proof==='pending',approved=person.proof==='approved';
 const incomplete=!counts.daily||missing||!counts.social;
 const possible=cycles<maxCycles&&left>=s.days-streak&&incomplete;
 if(boxes)actions.push('🎁 '+boxes+' Mystery Box'+(boxes===1?'':'es')+' ready to open in My Boxes.');
 if(approved)actions.push('✅ Your invite code is approved. Open Social Tasks to claim or confirm your progress.');
 if(possible){
  if(!counts.daily)actions.push('☀️ Complete today’s check-in.');
  if(missing)actions.push('🎡 Finish '+plural(missing,'more spin')+' today.');
  if(!counts.social&&!pending&&(!approved||!person.approved_today)){
   actions.push(person.proof==='rejected'?'🔄 Your invite code was rejected. Check it and submit again.':
    '✅ Finish 1 social task.'+(person.zulti?' For Zulti, submit your invite code and claim after admin approval.':''));
  }
 }
 if(pending&&possible&&!counts.social)actions.push('⏳ Your invite code is under review. Claim after approval for credit on the day you submitted it.');
 if(person.review==='rejected'&&person.partner)actions.push('🔄 Check your partner invite code and resubmit it in the bonus task.');
 if(!actions.length){
  if(!incomplete)return make('✅ Today’s tasks are complete!'+(left>1&&cycles<maxCycles?' Come back after 00:00 UTC to keep your streak going.':' Check My Boxes for your rewards.')+'\n\n📅 Ends '+deadline+'.','View my progress →');
  return null;
 }
 const intro=possible?`🔥 ${streak?streak+'/'+s.days+' days complete. Keep your streak going!':'Start your '+s.days+'-day streak today!'} Unlock a Mystery Box worth up to ${prize} TON.\n\n`:'';
 const timing=possible&&left>1?'Daily reset at 00:00 UTC. ':'';
 return make(intro+actions.join('\n')+'\n\n'+timing+'📅 Ends '+deadline+'.',
  boxes?'View my boxes 🎁':approved?'Open Social Tasks →':'View my challenge →',!boxes&&approved?'tasks':'christmas');
}

// Include subscribers who have not opened the Mini App or already checked in.
async function audience(campaign,now,telegramId){
 const today=Math.floor(now/DAY)*DAY;
 const filter=telegramId==null?'':' AND s.telegram_id=?';
 const people=await campaign.db.prepare(`SELECT u.id,s.telegram_id,a.completed_at,m.joined,m.review,
   (SELECT COUNT(*) FROM winter_members) AS members,
   (SELECT COUNT(*) FROM winter_boxes b WHERE b.uid=u.id AND b.opened IS NULL) AS boxes,
   EXISTS(SELECT 1 FROM social_task_catalog t JOIN social_code_tasks g ON t.id=g.task_id WHERE t.active=1 AND LOWER(t.url) LIKE 'https://%zulti.com%') AS zulti,
   EXISTS(SELECT 1 FROM winter_partner WHERE url<>'') AS partner,
   EXISTS(SELECT 1 FROM social_proofs p WHERE p.user_id=u.id AND p.status='approved' AND p.submitted_at>=?) AS approved_today,
   (SELECT p.status FROM social_proofs p JOIN social_task_catalog t ON t.id=p.task_id AND t.active=1
    WHERE p.user_id=u.id AND (p.status='approved' OR (p.status IN ('pending','rejected') AND p.submitted_at>=?))
    ORDER BY CASE WHEN p.status='approved' THEN 0 ELSE 1 END,p.submitted_at DESC LIMIT 1) AS proof
   FROM telegram_subscribers s LEFT JOIN users u ON s.telegram_id=u.telegram_id AND u.kind='telegram' LEFT JOIN accounts a ON a.user_id=u.id
   LEFT JOIN winter_members m ON m.uid=u.id
   WHERE s.enabled=1
   AND NOT EXISTS(SELECT 1 FROM telegram_delivery_state d WHERE d.telegram_id=s.telegram_id AND d.blocked=1)
   ${filter}`).all(today,today,...(telegramId==null?[]:[telegramId]));
 return people;
}

async function compose(campaign,s,person,now,snapshot){
 if(!person)return null;
 const progress=person.joined==null?null:await campaign.progress(person.id,person.joined,s,now,snapshot);
 return christmasMessage(s,person,progress,now,campaign.live&&person.members>=campaign.limit);
}

export async function refreshChristmasReminder(campaign,item){
 if(!campaign)return null;
 const now=campaign.s.now();
 if(item.event_key!==prefix(now)+item.telegram_id)return null;
 const {settings}=await campaign.settings();
 if(!active(campaign,settings,now))return null;
 const [person]=await audience(campaign,now,item.telegram_id);
 return compose(campaign,settings,person,now);
}

export async function christmasAudience(campaign){
 const now=campaign.s.now(),day=reminderDay(now);
 const {settings}=await campaign.settings();
 if(!active(campaign,settings,now))return null;
 const rows=[];
 const people=await audience(campaign,now);
 const snapshot=people.some(p=>p.joined!=null)?await campaign.progressData(settings):null;
 for(const p of people){
  const message=await compose(campaign,settings,p,now,snapshot);
  if(message)rows.push({key:prefix(now)+p.telegram_id,telegramId:p.telegram_id,message});
 }
 return {day,now,rows};
}

export async function queueChristmasReminders(campaign,{dryRun=false}={}){
 const audience=await christmasAudience(campaign);
 if(!audience)return null;
 const {day,now}=audience;
 const rows=audience.rows.map(r=>[r.key,r.telegramId,r.message.text,now,now]);
 return campaign.s.tx(async()=>{
  const existing=await campaign.db.prepare(`SELECT telegram_id FROM telegram_outbox WHERE
   (event_key LIKE ? OR event_key LIKE ? OR event_key LIKE ?) AND status IN ('sent','pending')`).all(
     'challenge-update:'+day+':%','activity-progress:'+day+':%','checkin-reminder:'+day+':%');
  const skip=new Set(existing.map(r=>r.telegram_id));
  if(dryRun)return {day,eligible:rows.filter(r=>!skip.has(r[1])).length};
  let challengeQueued=0;
  for(let i=0;i<rows.length;i+=100){
   const batch=rows.slice(i,i+100).filter(r=>!skip.has(r[1]));
   if(!batch.length)continue;
   const result=await campaign.db.prepare(`INSERT INTO telegram_outbox(event_key,telegram_id,body,retry_at,created_at)
    VALUES ${batch.map(()=>'(?,?,?,?,?)').join(',')} ON CONFLICT(event_key) DO NOTHING`).run(...batch.flat());
   challengeQueued+=result.changes;
  }
  return {day,queued:0,challengeQueued};
 });
}
