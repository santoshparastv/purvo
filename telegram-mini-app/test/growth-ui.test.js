import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
function fixture(t){
 const dom=new JSDOM(readFileSync(new URL('../public/index.html',import.meta.url),'utf8'));t.after(()=>dom.window.close());
 const calls=[],messages=[];
 const c=vm.createContext({$:s=>dom.window.document.querySelector(s),profile:{userId:'owner',kind:'telegram'},currentPage:'frens',escapeHTML:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),toast:s=>messages.push(s),referralInvite:async()=>({link:'https://t.me/pruvo_app_bot?startapp=ref_u_owner'}),api:async(p,data)=>{calls.push([p,data]);return {total:2,active:1,inactive:1,nextOffset:null,members:[{id:'friend',username:'user_1234567890123456',name:'Anika Shah',active:false,qualified:false,canPing:true,pingStatus:'Ping'},{id:'active',username:'generated',name:'<img src=x>',active:true,qualified:true,canPing:false,pingStatus:'Active'}]};}});
 vm.runInContext(app.slice(app.indexOf('function renderStreak('),app.indexOf('// Replay a brief tactile coin')),c);
 return {c,calls,messages,settle:()=>new Promise(r=>setImmediate(r))};
}
test('streak shows progress, both milestones and a new cycle without changing daily claim action',t=>{
 const {c}=fixture(t);c.renderStreak({days:7,cycleDay:7});assert.equal(c.$('#streak-progress').value,7);assert.equal(c.$('#streak-seven').classList.contains('achieved'),true);assert.equal(c.$('#streak-thirty').classList.contains('achieved'),false);
 c.renderStreak({days:30,cycleDay:30});assert.match(c.$('#streak-note').textContent,/next daily claim/);c.renderStreak({days:31,cycleDay:1});assert.equal(c.$('#streak-seven').classList.contains('achieved'),false);assert.equal(c.$('#daily').tagName,'BUTTON');
});
test('team renders qualification separately from activity and ping requires an explicit click',async t=>{
 const {c,calls,messages,settle}=fixture(t);await c.loadTeam();assert.equal(c.$('#team-active').textContent,'1');assert.equal(c.$('.team-person strong').textContent,'Anika Shah');assert.equal(c.$('.team-avatar').textContent,'A');assert(!c.$('#team-list').textContent.includes('user_1234567890123456'));assert.equal(c.$('#team-list img'),null);assert.match(c.$('#team-list').textContent,/Profile completion pending/);assert.equal(calls.some(([p])=>p.includes('/ping')),false);
 c.$('[data-ping]').click();await settle();assert.deepEqual(JSON.parse(JSON.stringify(calls.find(([p])=>p==='/referrals/ping')[1])),{memberId:'friend'});assert.match(messages[0],/Ping queued/);assert.equal(c.$('#team-more').hidden,true);
});
test('late team response cannot replace another signed-in account view',async t=>{
 const {c}=fixture(t);let resolve;c.api=()=>new Promise(r=>resolve=r);const request=c.loadTeam();c.profile={userId:'different',kind:'telegram'};resolve({members:[]});await request;assert.equal(c.$('#team-list').innerHTML,'');
});
test('invite card precedes team controls and unavailable ping stays visible with reason',async t=>{
 const {c}=fixture(t);await c.loadTeam();
 const active=c.$('[data-ping="active"]');assert.equal(active.disabled,true);assert.match(active.parentElement.textContent,/Already active/);
 assert.equal(c.$('#team-refresh').disabled,false);
 assert.ok(c.$('.invite-card').compareDocumentPosition(c.$('#team-list'))&4);
});
test('empty teams explain where Ping appears and refresh recovers failed load',async t=>{
 const {c,settle}=fixture(t);c.api=async()=>{throw new Error('Temporary connection error');};await c.loadTeam();assert.equal(c.$('#team-total').textContent,'Unavailable');assert.equal(c.$('#team-refresh').disabled,false);
 c.api=async()=>({total:0,active:0,inactive:0,members:[],nextOffset:null});c.$('#team-refresh').click();await settle();assert.match(c.$('#team-list').textContent,/No team members yet/);assert.match(c.$('#team-list').textContent,/Ping option/);assert.equal(c.$('#team-active').textContent,'0');assert.equal(c.$('#team-feedback').textContent,'');
});
