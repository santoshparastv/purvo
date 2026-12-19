import {randomUUID} from 'node:crypto';
import {HttpError} from './auth.js';

const post='https://x.com/pruvo_app/status/2123779574089826724';
export const socialTasks=[
  {id:'x-post-2123779574089826724-repost',title:'Like & Repost on X',description:'Like and repost our PRUVO post.',url:post,icon:'𝕏',reward:500},
  {id:'x-post-2123779574089826724-share',title:'Share this post',description:'Share our PRUVO post on X.',url:'https://x.com/intent/post?url='+encodeURIComponent(post),icon:'↗',reward:500},
  {id:'x-follow-pruvo',title:'Follow PRUVO on X',description:'Follow @pruvo_app for news and updates.',url:'https://x.com/pruvo_app',icon:'𝕏',reward:500},
  {id:'telegram-join-pruvo',title:'Join our Telegram channel',description:'Join @PruvoOfficial and stay in the loop.',url:'https://t.me/PruvoOfficial',icon:'↗',reward:500},
  {id:'visit-pruvo-website',title:'Visit Website',description:'Explore the official PRUVO website.',url:'https://www.pruvoapp.xyz/',icon:'↗',reward:500}
];
export const socialCatalogSchema=`CREATE TABLE IF NOT EXISTS social_task_catalog (
 id TEXT PRIMARY KEY,title TEXT NOT NULL,description TEXT NOT NULL,url TEXT NOT NULL,
 icon TEXT NOT NULL,reward INTEGER NOT NULL,active INTEGER NOT NULL,revision INTEGER NOT NULL)`;
export async function listSocialTasks(store,all=false){
 const rows=await store.db.prepare('SELECT * FROM social_task_catalog ORDER BY id').all();
 const gated=new Set((await store.db.prepare('SELECT task_id FROM social_code_tasks').all()).map(r=>r.task_id));
 const ordering=await store.db.prepare('SELECT id,position FROM social_task_order').all();
 const positions=new Map(ordering.map(r=>[r.id,r.position]));
 const catalog=new Map(socialTasks.map(t=>[t.id,{...t,active:1,revision:0}]));
 for(const row of rows)catalog.set(row.id,row);
 return [...catalog.values()].map((t,i)=>({...t,inviteRequired:gated.has(t.id),position:positions.get(t.id)??i+1}))
  .sort((a,b)=>a.position-b.position).map((t,i)=>({...t,position:i+1})).filter(t=>all||t.active===1);
}
export async function saveSocialTask(store,market,actor,data){
 if(actor?.role!=='admin')throw new HttpError(403,'Admin access required.');
 const field=(name,max)=>{const v=data[name];if(typeof v!=='string'||!v.trim()||v.trim().length>max)throw new HttpError(400,`Enter a valid ${name}.`);return v.trim();};
 const title=field('title',90),description=field('description',300),url=field('url',2000),icon=field('icon',8);
 let link;try{link=new URL(url);}catch{throw new HttpError(400,'Enter a valid HTTPS link.');}
 if(link.protocol!=='https:'||link.username||link.password)throw new HttpError(400,'Enter a valid HTTPS link.');
 if(!Number.isSafeInteger(data.reward)||data.reward<1||data.reward>1000000)throw new HttpError(400,'Reward must be between 1 and 1000000 tPRU.');
 if(typeof data.active!=='boolean')throw new HttpError(400,'Choose active or paused.');
 return store.tx(async()=>{
 const catalog=await listSocialTasks(store,true),current=data.id?catalog.find(t=>t.id===data.id):null;
 if(data.id&&!current)throw new HttpError(404,'Social task not found.');
 if(current&&data.revision!==current.revision)throw new HttpError(409,'This task changed. Refresh before saving.');
 const id=current?.id||'social-'+randomUUID(),revision=(current?.revision||0)+1;
 const inviteRequired=current?.inviteRequired||data.inviteRequired===true||/(^|\.)zulti\.com$/i.test(link.hostname);
 if(inviteRequired)await store.db.prepare('INSERT OR IGNORE INTO social_code_tasks(task_id) VALUES(?)').run(id);
 const position=data.position??current?.position??catalog.length+1,max=catalog.length+(current?0:1);
 if(!Number.isSafeInteger(position)||position<1||position>max)throw new HttpError(400,`Display order must be a whole number from 1 to ${max}.`);
 const ordered=catalog.filter(t=>t.id!==id);
 ordered.splice(position-1,0,{id,title,description,url,icon,reward:data.reward,active:Number(data.active),revision});
 for(let index=0;index<ordered.length;index++){
  const task=ordered[index],before=catalog.find(t=>t.id===task.id);
  if(task.id!==id&&before.position!==index+1)task.revision++;
  if(task.id===id||before.position!==index+1)await store.db.prepare(`INSERT INTO social_task_catalog(id,title,description,url,icon,reward,active,revision) VALUES(?,?,?,?,?,?,?,?)
   ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,url=excluded.url,icon=excluded.icon,reward=excluded.reward,active=excluded.active,revision=excluded.revision`).run(task.id,task.title,task.description,task.url,task.icon,task.reward,task.active,task.revision);
  await store.db.prepare('INSERT INTO social_task_order(id,position) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET position=excluded.position').run(task.id,index+1);
 }
 await market.audit(actor,current?'social_task_updated':'social_task_created',JSON.stringify({id,before:current,after:{title,description,url,icon,inviteRequired,reward:data.reward,active:data.active,revision,position},order:ordered.map(t=>t.id)}));
 return {id,revision};
 });
}
export async function installSocialTasks(store){
  await store.db.exec(socialCatalogSchema);
  await store.db.exec(`CREATE TABLE IF NOT EXISTS social_code_tasks(task_id TEXT PRIMARY KEY);
   CREATE TABLE IF NOT EXISTS social_proofs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),task_id TEXT NOT NULL,
    code TEXT NOT NULL,status TEXT NOT NULL,submitted_at BIGINT NOT NULL,reviewed_at BIGINT,claimed_at BIGINT,reward INTEGER NOT NULL,
    UNIQUE(user_id,task_id));
   CREATE UNIQUE INDEX IF NOT EXISTS social_code_unique ON social_proofs(task_id,LOWER(code)) WHERE status<>'rejected';
   INSERT INTO social_code_tasks(task_id) SELECT id FROM social_task_catalog
    WHERE LOWER(url) LIKE 'https://zulti.com/%' OR LOWER(url) LIKE 'https://%.zulti.com/%'
     OR LOWER(url)='https://zulti.com' ON CONFLICT(task_id) DO NOTHING;`);
  await store.db.exec('CREATE TABLE IF NOT EXISTS social_task_order(id TEXT PRIMARY KEY,position INTEGER NOT NULL)');
  await store.db.exec(`CREATE TABLE IF NOT EXISTS social_task_starts (
    user_id TEXT NOT NULL REFERENCES users(id),task_id TEXT NOT NULL,started_at BIGINT NOT NULL,
    PRIMARY KEY(user_id,task_id))`);
}
export async function socialStatus(store,uid){
  const starts=await store.db.prepare('SELECT task_id FROM social_task_starts WHERE user_id=?').all(uid);
  const rewards=await store.db.prepare("SELECT event_key FROM ledger WHERE user_id=? AND type='social'").all(uid);
  const keys=new Set(rewards.map(r=>r.event_key));
  const tasks=await listSocialTasks(store);
  const rows=await store.db.prepare('SELECT task_id,status,reward FROM social_proofs WHERE user_id=?').all(uid);
  const socialReviews={};
  for(const task of tasks.filter(t=>t.inviteRequired)){
    const row=rows.find(r=>r.task_id===task.id);
    socialReviews[task.id]={status:row?.status||'new',reward:row?.reward??task.reward,credited:keys.has('social:'+uid+':'+task.id)};
  }
  const completed=tasks.filter(t=>t.inviteRequired?socialReviews[t.id].status==='claimed':keys.has('social:'+uid+':'+t.id));
  return {socialReviews,startedSocialTaskIds:starts.map(r=>r.task_id),completedSocialTaskIds:completed.map(t=>t.id),socialTaskCount:tasks.length};
}

export async function socialReviews(store,market,actor,decision){
  if(actor?.role!=='admin')throw new HttpError(403,'Admin access required.');
  if(decision)return store.tx(async()=>{
    const {id,status}=decision;
    if(typeof id!=='string'||!['approved','rejected'].includes(status))throw new HttpError(400,'Choose a review decision.');
    const result=await store.db.prepare("UPDATE social_proofs SET status=?,reviewed_at=? WHERE id=? AND status='pending'").run(status,store.now(),id);
    if(!result.changes)throw new HttpError(409,'Submission changed. Refresh the queue.');
    await market.audit(actor,'social_invite_'+status,id);
    return {ok:true};
  });
  return store.db.prepare(`SELECT p.id,p.task_id,p.code,p.submitted_at,p.reward,a.username,a.public_id FROM social_proofs p
    JOIN accounts a ON a.user_id=p.user_id WHERE p.status='pending' ORDER BY p.submitted_at`).all();
}

export async function socialAction(store,uid,data,claim=false){
  await store.requireOnboarding(uid);
  return store.tx(async()=>{
    const task=(await listSocialTasks(store)).find(t=>t.id===data.taskId);
    if(!task)throw new HttpError(400,'Choose an available social task.');
    const key='social:'+uid+':'+task.id;
    let awarded=0;
    if(claim==='submit'){
      const code=typeof data.code==='string'?data.code.trim():'';
      if(!task.inviteRequired||!/^[-a-z0-9_]{3,64}$/i.test(code))throw new HttpError(400,'Enter a valid invite code (3–64 letters, digits, - or _).');
      const old=await store.db.prepare('SELECT status FROM social_proofs WHERE user_id=? AND task_id=?').get(uid,task.id);
      if(old&&old.status!=='rejected')throw new HttpError(409,'Code already submitted. Refresh your status.');
      if(await store.db.prepare("SELECT 1 FROM social_proofs WHERE task_id=? AND LOWER(code)=? AND status<>'rejected'").get(task.id,code.toLowerCase()))throw new HttpError(409,'This invite code is already in use.');
      await store.db.prepare(`INSERT INTO social_proofs(id,user_id,task_id,code,status,submitted_at,reward)
        VALUES(?,?,?,?,'pending',?,?) ON CONFLICT(user_id,task_id) DO UPDATE SET id=excluded.id,code=excluded.code,
        status='pending',submitted_at=excluded.submitted_at,reward=excluded.reward,reviewed_at=NULL`).run(randomUUID(),uid,task.id,code,store.now(),task.reward);
    }else if(claim){
      let reward=task.reward;
      if(task.inviteRequired){
        const proof=await store.db.prepare('SELECT id,status,reward FROM social_proofs WHERE user_id=? AND task_id=?').get(uid,task.id);
        if(!proof||!['approved','claimed'].includes(proof.status))throw new HttpError(409,'Submit your invite code and wait for admin approval.');
        if(proof.status==='claimed')return {awarded:0,profile:await store.profile(uid)};
        reward=proof.reward;
        await store.db.prepare("UPDATE social_proofs SET status='claimed',claimed_at=? WHERE id=?").run(store.now(),proof.id);
      }else{
        if(data.confirmed!==true)throw new HttpError(400,'Confirm that you completed this task.');
        if(!await store.db.prepare('SELECT 1 FROM social_task_starts WHERE user_id=? AND task_id=?').get(uid,task.id))throw new HttpError(409,'Open the task before claiming your reward.');
      }
      if(await store.grant(uid,key,'social',reward))awarded=reward;
    }else{
      await store.db.prepare('INSERT OR IGNORE INTO social_task_starts(user_id,task_id,started_at) VALUES(?,?,?)').run(uid,task.id,store.now());
    }
    return {awarded,profile:await store.profile(uid)};
  });
}
