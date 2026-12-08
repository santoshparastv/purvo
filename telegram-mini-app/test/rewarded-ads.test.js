import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {configureRewardedAds,completeRewardedAd} from '../src/rewarded-ads.js';
import {complete} from './helpers.js';
async function fixture(t){
  let now=Date.parse('2026-11-18T12:00:00Z');const store=await Store.open(':memory:',()=>now);t.after(()=>store.close());
  configureRewardedAds(store,'60351');
  const auth=await store.telegram({id:'60001',firstName:'Learner',replayKey:'fixture',startParam:''});const uid=await store.authenticate(auth.token);await complete(store,uid);
  return {store,uid,token:auth.token,advance:ms=>now+=ms};
}
test('rewarded ads preserve five daily slots, require completion and consume each session once',async t=>{
  const {store,uid,token}=await fixture(t);
  await assert.rejects(()=>store.startSpinAd(uid,token),{status:409});await store.spin(uid);
  for(let slot=2;slot<=5;slot++){
    const ad=await store.startSpinAd(uid,token);assert.equal(ad.kind,'adsgram');assert.equal(ad.blockId,'60351');assert.equal(ad.slot,slot);
    const claim={adId:ad.id,slot,day:ad.day};
    await assert.rejects(()=>store.spin(uid,claim,token),{status:403});
    await assert.rejects(()=>completeRewardedAd(store,uid,token,{id:ad.id,completed:false}),{status:400});
    assert.equal((await store.profile(uid)).spinsToday,slot-1);
    await completeRewardedAd(store,uid,token,{id:ad.id,completed:true});
    await completeRewardedAd(store,uid,token,{id:ad.id,completed:true});
    assert.equal((await store.startSpinAd(uid,token)).complete,true);
    const results=await Promise.all([store.spin(uid,claim,token),store.spin(uid,claim,token)]);
    assert.equal(results.filter(r=>r.awarded).length,1);
    await assert.rejects(()=>completeRewardedAd(store,uid,token,{id:ad.id,completed:true}),{status:409});
  }
  await assert.rejects(()=>store.startSpinAd(uid,token),{status:409});assert.equal((await store.profile(uid)).spinsToday,5);
});
test('reward reports cannot change user, block, slot or points; wrong sessions and expired ads fail',async t=>{
  const {store,uid,token,advance}=await fixture(t);await store.spin(uid);const ad=await store.startSpinAd(uid,token);
  await assert.rejects(()=>completeRewardedAd(store,uid,'other-token',{id:ad.id,completed:true}),{status:409});
  await assert.rejects(()=>completeRewardedAd(store,uid,token,{id:ad.id,completed:true,points:99999}),{status:400});
  await assert.rejects(()=>store.spinAdProgress(uid,token,{id:ad.id,position:30,playing:true,sequence:1}),{status:409});
  const other=await store.telegram({id:'60002',firstName:'Other',replayKey:'other',startParam:''}),otherId=await store.authenticate(other.token);await complete(store,otherId);
  await assert.rejects(()=>completeRewardedAd(store,otherId,other.token,{id:ad.id,completed:true}),{status:409});
  advance(600001);await assert.rejects(()=>completeRewardedAd(store,uid,token,{id:ad.id,completed:true}),{status:409});
  const next=await store.startSpinAd(uid,token);assert.notEqual(next.id,ad.id);await completeRewardedAd(store,uid,token,{id:next.id,completed:true});
  configureRewardedAds(store,'60352');await assert.rejects(()=>store.spin(uid,{adId:next.id,slot:2,day:next.day},token),{status:409});
  configureRewardedAds(store,'60351');advance(86400000);await assert.rejects(()=>store.spin(uid,{adId:next.id,slot:2,day:next.day},token),{status:409});assert.equal((await store.spin(uid)).slot,1);
});
test('new session replaces old pending ad; sandbox and non-reward block IDs are rejected',async t=>{
  const {store,uid,token}=await fixture(t);await store.spin(uid);const ad=await store.startSpinAd(uid,token),otherToken=await store.issueSession(uid);
  const newer=await store.startSpinAd(uid,otherToken);assert.notEqual(newer.id,ad.id);
  await assert.rejects(()=>completeRewardedAd(store,uid,token,{id:ad.id,completed:true}),{status:409});
  const guest=await store.sandbox(),guestId=await store.authenticate(guest.token);await complete(store,guestId);await store.spin(guestId);
  await assert.rejects(()=>store.startSpinAd(guestId,guest.token),{status:403});
  for(const id of ['int-60351','task-60351','0','60351<script>',60351])assert.throws(()=>configureRewardedAds(store,id));
});
