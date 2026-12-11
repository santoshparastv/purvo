import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const controls=source.slice(source.indexOf('function renderSpin()'),source.indexOf('async function loadRanks('));
function fixture(t,used=0){
  const dom=new JSDOM(readFileSync(new URL('../public/index.html',import.meta.url),'utf8'));
  t.after(()=>dom.window.close());
  let finishAd,rejectAd,finishSpin;const calls=[];
  const c=vm.createContext({
    $:s=>dom.window.document.querySelector(s),busy:false,currentPage:'spin',sheetCleanup:null,
    profile:{userId:'learner',spinsToday:used,spinDay:'2026-11-18',settings:{reduceMotion:true}},
    config:{spinRewards:[250,500,1000,2500,5000].map(points=>({points,chance:20}))},
    pointsText:String,formatDate:String,requireProfile:()=>true,sheet(){},close(){},syncTelegramBack(){},toast(){},
    createSpinAdController:()=>({watch:()=>{calls.push('ad');return new Promise((resolve,reject)=>{finishAd=resolve;rejectAd=reject;});}}),
    api:async path=>{calls.push(path);if(path==='/me')return {profile:c.profile};return new Promise(resolve=>finishSpin=()=>resolve(path==='/spin/prepare'?{profile:{...c.profile,pendingSpin:{day:c.profile.spinDay,slot:used+1,reward:250}}}:{profile:{...c.profile,pendingSpin:null,spinsToday:used+1},reward:250,slot:used+1,awarded:true}));}
  });
  c.render=p=>{if(p)c.profile=p;c.renderSpin();};vm.runInContext(controls,c);c.renderSpin();
  const center=c.$('#spin-center'),button=c.$('#spin-button');
  return {c,center,button,calls,finishAd:()=>finishAd({id:'ad',day:c.profile.spinDay,slot:used+1}),rejectAd:()=>rejectAd(Error('Ad cancelled')),finishSpin:()=>finishSpin(),settle:()=>new Promise(r=>setImmediate(r))};
}
test('spin reveals a pending amount, then the first reward is claimed without an ad',async t=>{
  const f=fixture(t);f.center.click();f.center.click();assert.deepEqual(f.calls,['/spin/prepare']);assert.equal(f.button.disabled,true);
  f.finishSpin();await f.settle();assert.equal(f.c.profile.spinsToday,0);assert.equal(f.button.textContent,'Claim 250 tPRU');
  f.button.click();assert.deepEqual(f.calls,['/spin/prepare','/spin']);f.finishSpin();await f.settle();assert.equal(f.c.profile.spinsToday,1);
});
test('later spin reveals before ad; closing the claim ad retains the same reward',async t=>{
  const f=fixture(t,1);f.center.click();assert.deepEqual(f.calls,['/spin/prepare']);f.finishSpin();await f.settle();
  f.button.click();assert.equal(f.calls.at(-1),'ad');f.rejectAd();await f.settle();assert.equal(f.c.profile.pendingSpin.reward,250);assert.equal(f.c.profile.spinsToday,1);
  assert.equal(f.c.$('#spin-result').textContent,'Ad cancelled');
  f.button.click();f.finishAd();await f.settle();assert.equal(f.calls.at(-1),'/spin');f.finishSpin();await f.settle();assert.equal(f.c.profile.spinsToday,2);
});
test('both spin entry points remain disabled after five daily spins',t=>{
  const f=fixture(t,5);f.center.click();f.button.click();assert.deepEqual(f.calls,[]);assert.equal(f.center.disabled,true);assert.equal(f.button.disabled,true);assert.equal(f.center.getAttribute('aria-label'),'All 5 spins complete');
});
