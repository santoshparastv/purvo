import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {watchRewardedAd,adFailureMessage} from '../public/rewarded-ad.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function fixture(t,{saveFails=false,timeoutMs=10000,cooldownMs=0}={}){
  const dom=new JSDOM('<dialog><div></div></dialog>',{url:'https://pruvo.example'}),old={window:globalThis.window,document:globalThis.document};
  globalThis.window=dom.window;globalThis.document=dom.window.document;
  let cleanup,current=true,resolveAd,rejectAd,calls=0,destroyed=0;
  const listeners=new Map(),dialog=document.querySelector('dialog');
  const controller={addEventListener:(event,fn)=>listeners.set(event,fn),removeEventListener:event=>listeners.delete(event),destroy:()=>destroyed++,show:()=>{assert.equal(dialog.open,false,'native dialog must not cover the SDK ad');return new Promise((resolve,reject)=>{resolveAd=resolve;rejectAd=reject;});}};
  const options={session:{id:'fixture',day:'2026-11-18',slot:2,blockId:'60351'},
    api:async(path,data)=>{assert.equal(path,'/spin/ad/complete');assert.deepEqual(data,{id:'fixture',completed:true});calls++;if(saveFails&&calls===1)throw Error('Network');return {complete:true};},
    sheet:html=>{cleanup?.();dialog.open=true;dialog.querySelector('div').innerHTML=html;},close:()=>{dialog.open=false;cleanup?.();},setCleanup:fn=>cleanup=fn,isCurrent:()=>current,timeoutMs,cooldownMs,
    loadSDK:async()=>({init:config=>{assert.equal(config.blockId,'60351');return controller;}})};
  t.after(()=>{cleanup?.();dom.window.close();Object.assign(globalThis,old);});
  return {options,watch:()=>watchRewardedAd(options),emit:event=>listeners.get(event)?.(),resolve:result=>resolveAd(result),reject:()=>rejectAd(Error()),calls:()=>calls,cancel:()=>cleanup?.(),current:value=>current=value,destroyed:()=>destroyed};
}
test('Adsgram auto-starts and requires reward event plus completion',async t=>{
  const f=await fixture(t),watch=f.watch();await tick();f.emit('onReward');f.resolve({done:true,error:false});assert.equal((await watch).slot,2);assert.equal(f.calls(),1);
});
test('skip, no fill, SDK rejection and an interstitial-like close do not report a reward',async t=>{
  for(const failure of ['onSkip','onBannerNotFound','onError','reject','resolved-without-reward']){
    const f=await fixture(t),watch=f.watch(),rejected=assert.rejects(watch,/reward is still waiting to be claimed/);await tick();
    if(failure==='reject')f.reject();else if(failure==='resolved-without-reward')f.resolve({done:true,error:false});else f.emit(failure);
    await rejected;assert.equal(f.calls(),0);
  }
});
test('late success after cancelling or changing account never reports completion',async t=>{
  const f=await fixture(t),watch=f.watch(),rejected=assert.rejects(watch,/reward is still waiting to be claimed/);await tick();f.cancel();f.resolve({done:true,error:false});await rejected;assert.equal(f.calls(),0);
});
test('completion save can be retried without showing a second ad',async t=>{
  const f=await fixture(t,{saveFails:true}),watch=f.watch();await tick();f.emit('onReward');f.resolve({done:true,error:false});await tick();
  assert.match(document.querySelector('dialog').textContent,/without watching another ad/);document.querySelector('#retry-ad-confirm').click();await watch;assert.equal(f.calls(),2);
});
test('a stuck SDK and a load failure release the spin flow without a reward',async t=>{
  const f=await fixture(t,{timeoutMs:15});const watch=f.watch();const rejected=assert.rejects(watch,/did not finish/);await tick();await rejected;assert.equal(f.calls(),0);
  f.options.loadSDK=async()=>{throw Error('blocked');};await assert.rejects(f.watch(),/could not connect/);assert.equal(f.calls(),0);
});
test('expired sessions, no fill and fast repeat ads show the correct recovery',async t=>{
 for(const [event,message] of [['onTooLongSession',/Close the Mini App/],['onNonStopShow',/wait a few seconds/],['onBannerNotFound',/ad provider/]]){
  const f=await fixture(t),watch=f.watch(),rejected=assert.rejects(watch,message);await tick();f.emit(event);await rejected;assert.equal(f.calls(),0);
 }
 assert.match(adFailureMessage({description:'Unable to retrieve launch parameters'}),/Telegram bot/);
});
test('consecutive ads wait for the provider cooldown without consuming another reward',async t=>{
 const f=await fixture(t,{cooldownMs:30});const first=f.watch();await tick();f.emit('onReward');f.resolve({done:true,error:false});await first;
 const second=f.watch();const rejected=assert.rejects(second,/Ad closed/);await tick();assert.equal(document.querySelector('dialog').open,true);assert.match(document.querySelector('dialog').textContent,/Preparing your next ad/);assert.equal(f.calls(),1);f.cancel();await rejected;
});
