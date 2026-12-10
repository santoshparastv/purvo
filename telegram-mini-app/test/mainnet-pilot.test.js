import test from 'node:test';
import assert from 'node:assert/strict';
import {Address} from '@ton/core';
import {Store} from '../src/store.js';
import {TonWithdrawals} from '../src/ton-withdrawals.js';
import {complete} from './helpers.js';
import {createApp} from '../src/server.js';
test('mainnet test pins recipient, exact amount, single payment and mainnet destination',async t=>{
 const s=await Store.open(':memory:');t.after(()=>s.close());const {token}=await s.sandbox(),uid=await s.authenticate(token);await complete(s,uid);
 const treasury='0:'+'11'.repeat(32),recipient='0:'+'22'.repeat(32);let address=treasury;
 const w={network:'mainnet',chain:'-239',status:async()=>({connected:true,networkMatches:true,address})};
 const service=new TonWithdrawals(s,{status:async()=>({requirementsMet:true})},w,{enabled:true,treasury,closeAt:0,mainnetTest:{recipient,amount:'0.02'}});await service.initialize();
 await assert.rejects(service.request(uid),{status:403});address=recipient;
 await assert.rejects(service.request(uid,{amount:'0.0001'}),{status:400});
 const r=await service.request(uid,{amount:'0.02',requestKey:'mainnet-request-001'});assert.equal(r.amount,'20000000');
 const approved=await service.review({role:'admin'},{id:r.id,decision:'approve'});assert.equal(approved.transaction.network,'-239');assert.equal(Address.parseFriendly(approved.transaction.messages[0].address).isTestOnly,false);
 await assert.rejects(service.review({role:'admin'},{id:r.id,decision:'approve'}),{status:409});
 const other=await s.sandbox(),uid2=await s.authenticate(other.token);await complete(s,uid2);
 await assert.rejects(service.request(uid2,{requestKey:'mainnet-request-002'}),{status:409});
});
test('mainnet test cannot bypass isolation',async()=>{
 await assert.rejects(createApp({mainnetTest:{},withdrawalPilot:false}),/isolated withdrawal pilot/);
 await assert.rejects(createApp({mainnetTest:{},withdrawalPilot:true,tonNetwork:'mainnet',vercel:true}),/isolated local/);
});
