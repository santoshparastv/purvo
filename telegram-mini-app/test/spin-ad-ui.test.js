import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createSpinAdController} from '../public/spin-ad.js';

async function fixture(t,{blocked=false}={}){
  const dom=new JSDOM('<div id="sheet-content"></div>',{pretendToBeVisual:true}),doc=dom.window.document;
  const old={document:globalThis.document,setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};
  globalThis.document=doc;let tick,cleanup,plays=0,paused=true,done=false,closed=0;
  globalThis.setInterval=fn=>{tick=fn;return 1;};globalThis.clearInterval=()=>{};
  const proto=dom.window.HTMLMediaElement.prototype;
  Object.defineProperty(proto,'paused',{get:()=>paused});Object.defineProperty(proto,'readyState',{get:()=>4});
  proto.play=async function(){plays++;assert.equal(this.muted,true);assert.equal(this.playsInline,true);if(blocked)throw Error('Autoplay blocked');paused=false;};
  proto.pause=function(){paused=true;this.onpause?.();};proto.load=()=>{};
  const updates=[];
  const controller=createSpinAdController({
    api:async(path,data)=>{if(path==='/spin/ad/start')return {id:'ad-session',slot:2,day:'2026-11-18',complete:false};updates.push(data);return {complete:done,watchedSeconds:done?30:0};},
    sheet:html=>doc.querySelector('#sheet-content').innerHTML=html,
    close:()=>{closed++;cleanup?.();},setCleanup:fn=>cleanup=fn
  });
  t.after(()=>{cleanup?.();Object.assign(globalThis,old);dom.window.close();});
  const until=async fn=>{for(let i=0;i<30;i++){if(fn())return;await new Promise(r=>setImmediate(r));}throw Error('Ad UI did not settle.');};
  return {doc,controller,updates,until,tick:()=>tick(),complete:()=>done=true,plays:()=>plays,closed:()=>closed};
}
test('one watch action starts muted playback and server completion continues without a second button',async t=>{
  const f=await fixture(t),watch=f.controller.watch();
  await f.until(()=>f.plays()===1);assert.equal(f.updates[0].position,0);assert.equal(f.updates[0].playing,true);
  assert.equal(f.doc.querySelector('#ad-play').textContent,'Pause ad Ⅱ');assert.equal(f.doc.querySelector('#ad-continue'),null);
  f.complete();f.doc.querySelector('video').currentTime=30;f.tick();
  assert.equal((await watch).id,'ad-session');assert.equal(f.closed(),1);
});
test('blocked autoplay shows an explicit resume fallback and exiting grants no completion',async t=>{
  const f=await fixture(t,{blocked:true}),watch=f.controller.watch();const rejected=assert.rejects(watch,/Ad closed/);
  await f.until(()=>f.doc.querySelector('#ad-status')?.textContent.includes('browser needs'));
  assert.equal(f.doc.querySelector('#ad-play').hidden,false);assert.match(f.doc.querySelector('#ad-play').textContent,/Resume/);
  f.doc.querySelector('#ad-exit').click();await rejected;
});
