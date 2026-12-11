import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
test('reports navigate task detail, date filters, participant pages and unique-user categories',async t=>{
 const dom=new JSDOM(await readFile(new URL('../public/portal.html',import.meta.url),'utf8'),{url:'https://pruvo.example/admin',runScripts:'outside-only'});t.after(()=>dom.window.close());
 const calls=[],metric={users:2,completions:3,points:1500,starters:3,starts:3,dau:1,wau:2,mau:2};
 dom.window.fetch=async url=>{
  calls.push(url);const p=new URL(url,'https://pruvo.example');
  if(p.pathname.endsWith('/dashboard'))return {ok:true,json:async()=>({role:'admin',campaigns:[]})};
  if(p.pathname.endsWith('/analytics-tasks'))return {ok:true,json:async()=>({generatedAt:1,from:'2026-12-01',to:'2026-12-10',selected:p.searchParams.get('task')||'',summary:metric,tasks:[{id:'social:test',title:'<img src=x> Task',type:'social',active:true,startTracking:true,...metric}],daily:[{day:'2026-12-10',...metric}],members:[{user_id:'123',displayName:'<script>Member',actions:1,points:500,first_at:1,last_at:2}],memberCount:51,page:Number(p.searchParams.get('page')||1),pages:2,participantType:p.searchParams.get('participants')||'completed',notes:['Unique completers, not clicks.']})};
  if(p.pathname.endsWith('/analytics'))return {ok:true,json:async()=>({generatedAt:1,from:'2026-12-01',to:'2026-12-10',base:{total:2,onboarded:1},activity:{dau:1,wau:2,mau:2},timeline:[],retention:[],rewards:[],spins:{total:0},referrals:{qualified:0},notes:[]})};
  return {ok:false,status:503,json:async()=>({error:'Not available'})};
 };
 dom.window.eval(await readFile(new URL('../public/portal.js',import.meta.url),'utf8'));
 const flush=()=>new Promise(r=>setTimeout(r,0)),doc=dom.window.document;await flush();
 doc.querySelector('[data-section=analytics]').click();await flush();
 assert.match(doc.querySelector('#panel').textContent,/Task WAU/);assert.equal(doc.querySelector('#panel img'),null);
 doc.querySelector('[data-report-task]').click();await flush();
 assert.match(doc.querySelector('#panel').textContent,/Who did this task/);assert.equal(doc.querySelector('#panel script'),null);
 doc.querySelector('#task-members-next').click();await flush();assert.ok(calls.some(url=>url.includes('page=2')));
 const f=doc.querySelector('#analytics-range');f.elements.from.value='2026-12-05';f.dispatchEvent(new dom.window.SubmitEvent('submit',{bubbles:true,cancelable:true}));await flush();
 assert.ok(calls.at(-1).includes('from=2026-12-05'));assert.ok(calls.at(-1).includes('page=1'));
 doc.querySelector('[data-report-view=audience]').click();await flush();assert.match(doc.querySelector('#panel').textContent,/App WAU/);assert.doesNotMatch(doc.querySelector('#panel').textContent,/Retired task history/);
});
