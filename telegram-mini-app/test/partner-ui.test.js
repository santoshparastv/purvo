import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
test('brand signup shows recovery, requires project onboarding and opens campaigns',async t=>{
 const dom=new JSDOM(await readFile(new URL('../public/portal.html',import.meta.url),'utf8'),{url:'https://pruvo.example/brands',runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window,d=w.document;let signed=false,project=null;const calls=[];
 w.fetch=async(url,o)=>{const payload=o.body&&JSON.parse(o.body);calls.push({url,payload});if(url.endsWith('/signup')){signed=true;return {ok:true,json:async()=>({recovery:'private-test-recovery-key'})};}if(url.endsWith('/project'))project=payload;return {ok:signed,status:signed?200:401,json:async()=>signed?{role:'brand',account:{email:'owner@example.com'},project,campaigns:[],name:'Example'}:{error:'Sign in to your dashboard.'}};};
 w.eval(await readFile(new URL('../public/portal.js',import.meta.url),'utf8'));const flush=()=>new Promise(r=>setTimeout(r,0));await flush();
 assert.equal(d.querySelector('input[name=code]'),null);d.querySelector('[data-auth=signup]').click();
 const f=d.querySelector('#partner-auth');f.elements.name.value='Owner';f.elements.email.value='owner@example.com';f.elements.password.value='my strong unique password';
 f.dispatchEvent(new w.SubmitEvent('submit',{cancelable:true,submitter:f.querySelector('button')}));await flush();assert(d.querySelector('#recovery-key'));d.querySelector('#continue-account').click();await flush();assert(d.querySelector('#project-form'));assert.equal(d.querySelector('#campaign-form'),null);
 const p=d.querySelector('#project-form');p.elements.name.value='Example';p.elements.website.value='https://example.com';p.elements.description.value='A project description long enough to explain the product.';p.elements.goal.value='Reach new users';p.dispatchEvent(new w.SubmitEvent('submit',{cancelable:true,submitter:p.querySelector('button')}));await flush();assert(d.querySelector('#campaign-form'));d.querySelector('[data-section=project]').click();assert.equal(d.querySelector('#project-form').elements.name.value,'Example');
});
