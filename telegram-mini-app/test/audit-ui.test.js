import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import vm from 'node:vm';
import {formatTonBalance} from '../public/wallet.js';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const source=readFileSync(new URL('../public/market-ui.js',import.meta.url),'utf8').replace("import {formatTonBalance} from './wallet.js';",'').replace('export function','function');
function setup(t){const dom=new JSDOM(html);t.after(()=>dom.window.close());const c=vm.createContext({document:dom.window.document,formatTonBalance});vm.runInContext(source,c);let owner='one';const requests=[];const controller=c.createMarketController({api:()=>new Promise((resolve,reject)=>requests.push({resolve,reject})),getUser:()=>owner,escapeHTML:s=>String(s).replaceAll('<','&lt;'),hiddenBalance:()=>false});return {controller,requests,doc:dom.window.document,setOwner:v=>owner=v};}
const data=(delivery='PRIVATE')=>({balance:100,offers:[],redemptions:[{title:'Benefit',cost:20,status:'fulfilled',created_at:0,delivery}]});
test('reward responses and failures cannot overwrite a newer request',async t=>{const f=setup(t),a=f.controller.rewards(),b=f.controller.rewards();f.requests[1].resolve(data('NEW'));await b;f.requests[0].reject(new Error('OLD ERROR'));await a;assert.match(f.doc.querySelector('#redemption-list').textContent,/NEW/);assert.doesNotMatch(f.doc.querySelector('#rewards-list').textContent,/OLD ERROR/);});
test('logout clears private delivery instructions and ignores in-flight requests',async t=>{const f=setup(t);let a=f.controller.rewards();f.requests[0].resolve(data());await a;assert.match(f.doc.querySelector('#redemption-list').textContent,/PRIVATE/);a=f.controller.rewards();f.controller.reset();f.setOwner('two');f.requests[1].resolve(data('OLD PRIVATE'));await a;assert.equal(f.doc.querySelector('#redemption-list').textContent,'');assert.equal(f.doc.querySelector('#reward-balance').textContent,'—');});
test('account change protects rewards even before reset',async t=>{const f=setup(t),a=f.controller.rewards();f.setOwner('two');f.requests[0].resolve(data());await a;assert.doesNotMatch(f.doc.body.textContent,/PRIVATE/);});
test('navigation destinations exist and activity has one entry point',t=>{const dom=new JSDOM(html);t.after(()=>dom.window.close());const d=dom.window.document,ids=[...d.querySelectorAll('[id]')].map(e=>e.id);assert.equal(ids.length,new Set(ids).size);for(const b of d.querySelectorAll('[data-tab]'))assert.ok(d.getElementById(b.dataset.tab),b.dataset.tab);assert.equal(d.querySelector('#history'),null);assert.ok(d.querySelector('#profile-history'));});
