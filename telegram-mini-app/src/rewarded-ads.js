import {randomBytes} from 'node:crypto';
import {digest,HttpError} from './auth.js';

const dayOf=now=>new Date(now).toISOString().slice(0,10);
export function configureRewardedAds(store,blockId=''){
  if(typeof blockId!=='string'||blockId&&!/^[1-9][0-9]{0,11}$/.test(blockId))throw Error('Use a numeric AdsGram Reward Block ID.');
  store.adsgramBlockId=blockId;
  return {provider:blockId?'adsgram':'house',blockId:blockId||null};
}
const publicSession=row=>({id:row.id,day:row.day,slot:row.slot,complete:row.completed_at!==null,kind:'adsgram',blockId:row.block_id});
async function eligible(store,uid){
  if(!store.adsgramBlockId)throw new HttpError(404,'Rewarded ads are not configured.');
  await store.requireOnboarding(uid);
  const user=await store.db.prepare('SELECT kind FROM users WHERE id=?').get(uid);
  if(user?.kind!=='telegram')throw new HttpError(403,'Open PRUVO in Telegram to watch this ad.');
}
async function session(store,uid,token,id){
  if(typeof id!=='string'||!/^[A-Za-z0-9_-]{32}$/.test(id))throw new HttpError(400,'Invalid ad session.');
  const row=await store.db.prepare('SELECT * FROM rewarded_ads WHERE id=? AND user_id=? AND session_hash=?').get(id,uid,digest(token));
  if(!row||row.used||row.day!==dayOf(store.now())||row.expires_at<=store.now()||row.block_id!==store.adsgramBlockId)throw new HttpError(409,'This ad session ended. Return to spins and try again.');
  return row;
}
export async function startRewardedAd(store,uid,token){
  await eligible(store,uid);
  return store.tx(async()=>{
    const day=dayOf(store.now()),now=store.now();
    const {count}=await store.db.prepare('SELECT COUNT(*) AS count FROM spin_claims WHERE user_id=? AND day=?').get(uid,day);
    const slot=count+1;
    if(slot===1)throw new HttpError(409,'Your first spin is free. Spin first.');
    if(slot>5)throw new HttpError(409,'You have used all five spins today.');
    const old=await store.db.prepare('SELECT * FROM rewarded_ads WHERE user_id=? AND day=? AND slot=?').get(uid,day,slot);
    if(old&&!old.used&&old.session_hash===digest(token)&&old.expires_at>now&&old.block_id===store.adsgramBlockId)return publicSession(old);
    await store.db.prepare('DELETE FROM rewarded_ads WHERE expires_at<=? OR (user_id=? AND day=? AND slot=?)').run(now,uid,day,slot);
    const id=randomBytes(24).toString('base64url');
    await store.db.prepare('INSERT INTO rewarded_ads(id,user_id,session_hash,day,slot,block_id,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)').run(id,uid,digest(token),day,slot,store.adsgramBlockId,now,now+10*60000);
    return {id,day,slot,complete:false,kind:'adsgram',blockId:store.adsgramBlockId};
  });
}
// This is an authenticated SDK completion report, NOT a signed network receipt.
// Points-only alpha: cap rewards server-side and never use this as cash/payout proof.
export async function completeRewardedAd(store,uid,token,data){
  await eligible(store,uid);
  if(Object.keys(data).some(k=>!['id','completed'].includes(k))||data.completed!==true)throw new HttpError(400,'Finish the rewarded ad before continuing.');
  return store.tx(async()=>{
    const row=await session(store,uid,token,data.id);
    if(row.completed_at===null){
      await store.db.prepare('UPDATE rewarded_ads SET completed_at=? WHERE id=? AND completed_at IS NULL').run(store.now(),row.id);
      row.completed_at=store.now();
    }
    return publicSession(row);
  });
}
export async function consumeRewardedAd(store,uid,token,id,slot){
  const row=await session(store,uid,token,id);
  if(row.slot!==slot||row.completed_at===null)throw new HttpError(403,'Finish the rewarded ad before spinning.');
  await store.db.prepare('UPDATE rewarded_ads SET used=1 WHERE id=?').run(row.id);
}
