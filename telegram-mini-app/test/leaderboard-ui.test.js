import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
function fixture(t,data){
 const dom=new JSDOM(readFileSync(new URL('../public/index.html',import.meta.url),'utf8'));t.after(()=>dom.window.close());
 const c=vm.createContext({document:dom.window.document,$:s=>dom.window.document.querySelector(s),profile:{username:'member',displayName:'My name'},rankRequest:0,rankMode:'points',rankPeriod:'all',requireProfile:()=>true,pointsText:n=>Number(n).toLocaleString('en-US'),escapeHTML:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),avatarText:r=>(r.name||'M')[0],tab:()=>{},api:async()=>data});
 vm.runInContext(source.slice(source.indexOf('function rankMedal('),source.indexOf('function fillSettings(')),c);return c;
}
const entries=Array.from({length:5},(_,i)=>({rank:i+1,name:i===3?'<img src=x>':'Member '+(i+1),points:5000-i*100,knowledge:50+i,isYou:i===3}));
test('top three receive correctly ranked medals, remaining members use compact rows and own position is highlighted',async t=>{
 const c=fixture(t,{entries,total:5,you:entries[3]});await c.loadRanks();
 assert.equal(c.$('.rank-podium').children.length,3);assert(c.$('#rank-top .rank-podium'));assert.equal(c.$('#rank-list .rank-podium'),null);assert(c.$('#rank-top').compareDocumentPosition(c.$('#rank-you'))&4);assert(c.$('#rank-you').compareDocumentPosition(c.$('#rank-list'))&4);assert.equal(c.$('.rank-community').children.length,2);
 for(const color of ['gold','silver','bronze'])assert(c.$('.champion-medal .medal-'+color));
 assert.match(c.$('.rank-personal').textContent,/#4/);assert(c.$('.rank-community .is-you'));assert.equal(c.$('#rank-list img'),null);assert.match(c.$('.rank-community').textContent,/<img src=x>/);
 assert.equal(c.$('[data-rank-mode=knowledge]'),null);assert.equal(c.$('.champion-score').textContent,'5,000');assert.equal(c.$('.champion-unit').textContent,'tPRU');assert.doesNotMatch(c.document.body.textContent,/Knowledge/);
});
test('ties retain real rank badges and absent participants never produce placeholder winners',async t=>{
 const tied=entries.map(r=>({...r,rank:1}));const c=fixture(t,{entries:tied,total:5,you:null});await c.loadRanks();
 assert.equal(c.$('.rank-podium').querySelectorAll('.medal-gold').length,3);assert.equal(c.$('.rank-community').querySelectorAll('.medal-gold').length,2);assert(c.$('#join-ranks'));
 assert.deepEqual([...c.document.querySelectorAll('.rank-number')].map(e=>e.textContent),['4','5']);
 assert.deepEqual([...c.document.querySelectorAll('.rank-row-position strong')].map(e=>e.textContent),['#1','#1']);
 c.api=async()=>({entries:[],total:0,you:null});await c.loadRanks();assert.equal(c.$('.rank-podium'),null);assert.match(c.$('#rank-list').textContent,/Be among the first/);
});
test('late ranking responses cannot replace the latest filter and failed loads clear old personal scores',async t=>{
 const c=fixture(t,{entries,total:5,you:entries[0]});await c.loadRanks();let finish;
 c.api=()=>new Promise(r=>finish=r);const old=c.loadRanks();c.api=async()=>({entries:[entries[1]],total:1,you:null});c.rankPeriod='week';await c.loadRanks();finish({entries,total:5,you:entries[0]});await old;assert.equal(c.$('.rank-podium').children.length,1);assert(c.$('#join-ranks'));
 c.api=async()=>{throw Error('Network unavailable');};await c.loadRanks();assert.equal(c.$('#rank-you').textContent,'');assert.equal(c.$('#rank-top').textContent,'');assert(c.$('#retry-ranks'));
});
