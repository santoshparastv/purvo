import test from 'node:test';
import assert from 'node:assert/strict';
import {Address,beginCell,Dictionary,storeTransaction} from '@ton/core';
import {Store} from '../src/store.js';
import {TonWithdrawals,findReceipt} from '../src/ton-withdrawals.js';
import {WalletService} from '../src/wallet.js';
import {CHALLENGE} from '../src/challenge.js';
import {complete} from './helpers.js';
const treasury='0:'+ '11'.repeat(32),address='0:'+'22'.repeat(32),actor={role:'admin'};
async function setup(t){let now=CHALLENGE.end+1000,qualified=true,connected=true;const s=await Store.open(':memory:',()=>now);t.after(()=>s.close());const {token}=await s.sandbox(),uid=await s.authenticate(token);await complete(s,uid);const w={network:'testnet',chain:'-3',status:async()=>({connected,networkMatches:true,address}),rpc:async()=>[]};const service=new TonWithdrawals(s,{status:async()=>({requirementsMet:qualified})},w,{enabled:true,treasury});await service.initialize();return {s,uid,w,service,time:v=>now=v,qualify:v=>qualified=v,connect:v=>connected=v};}
function receipt(row,{src=row.treasury,dest=row.address,amount=row.amount,comment=row.payment_comment||row.comment,bounced=false,aborted=false,success=true,now=Math.floor(row.created_at/1000)+1,undeployed=false,credit=row.amount,reason='no-state',bounce=false}={}){
 const cell=beginCell().store(storeTransaction({address:BigInt('0x'+Address.parse(dest).hash.toString('hex')),lt:1n,prevTransactionHash:0n,prevTransactionLt:0n,now,outMessagesCount:0,oldStatus:'active',endStatus:undeployed?'uninitialized':'active',inMessage:{info:{type:'internal',ihrDisabled:true,bounce,bounced,src:Address.parse(src),dest:Address.parse(dest),value:{coins:BigInt(amount)},ihrFee:0n,forwardFee:0n,createdLt:0n,createdAt:now},body:beginCell().storeUint(0,32).storeStringTail(comment).endCell()},outMessages:Dictionary.empty(),totalFees:{coins:0n},stateUpdate:{oldHash:Buffer.alloc(32),newHash:Buffer.alloc(32)},description:{type:'generic',creditFirst:true,aborted,destroyed:false,...(undeployed?{creditPhase:{credit:{coins:BigInt(credit)}}}:{}),computePhase:undeployed?{type:'skipped',reason}:{type:'vm',success,messageStateUsed:false,accountActivated:false,gasFees:0n,gasUsed:0n,gasLimit:0n,mode:0,exitCode:success?0:32,vmSteps:0,vmInitStateHash:0n,vmFinalStateHash:0n}}})).endCell();return {data:cell.toBoc().toString('base64')};
}
test('only expired, unchanged and synchronized wallet histories allow reopening',async t=>{
 const f=await setup(t),r=await f.service.request(f.uid);
 f.service.live=true;
 const a=await f.service.review(actor,{id:r.id,decision:'approve'});
 const restore=()=>f.service.review(actor,{id:r.id,decision:'restore'});
 await assert.rejects(restore(),{status:409});
 let sync=a.transaction.validUntil,recipientLt='0',senderTime=sync-301;
 f.time((sync+61)*1000);
 f.w.rpc=async(method,p)=>method==='getTransactions'?[receipt(r,{now:senderTime,dest:treasury})]:{sync_utime:sync,last_transaction_id:{lt:p.address===treasury?'1':recipientLt}};
 await assert.rejects(restore(),{status:503});
 sync+=61;recipientLt='1';await assert.rejects(restore(),{status:409});
 recipientLt='0';senderTime+=2;await assert.rejects(restore(),{status:409});
 senderTime-=2;assert.equal((await restore()).status,'pending');
 await assert.rejects(restore(),{status:409});
});
test('constant public memo respects the recipient transaction baseline',async t=>{
 const f=await setup(t),r=await f.service.request(f.uid);
 assert.equal(r.payment_comment,'PRUVO APP');
 assert.equal(findReceipt([receipt(r)],{...r,min_lt:'1'}),null);
 assert.ok(findReceipt([receipt(r)],{...r,min_lt:'0'}));
 const approved=await f.service.review(actor,{id:r.id,decision:'approve'});
 const {Cell}=await import('@ton/core');const body=Cell.fromBase64(approved.transaction.messages[0].payload).beginParse();assert.equal(body.loadUint(32),0);assert.equal(body.loadStringTail(),'PRUVO APP');
});
test('requests require closed challenge, qualified account and verified testnet wallet',async t=>{const f=await setup(t);f.time(CHALLENGE.end-1);await assert.rejects(f.service.request(f.uid),{status:409});f.time(CHALLENGE.end+1);f.qualify(false);await assert.rejects(f.service.request(f.uid),{status:403});f.qualify(true);f.connect(false);await assert.rejects(f.service.request(f.uid),{status:409});f.connect(true);const before=(await f.s.profile(f.uid)).points;const rows=await Promise.all([f.service.request(f.uid),f.service.request(f.uid)]);assert.equal(rows[0].id,rows[1].id);assert.equal(rows[0].address,address);assert.equal((await f.s.profile(f.uid)).points,before);});
test('admin approval locks duplicate transfers and paid requires verified recipient receipt',async t=>{const f=await setup(t),r=await f.service.request(f.uid);await assert.rejects(f.service.review({role:'brand'},{id:r.id,decision:'approve'}),{status:403});const a=await f.service.review(actor,{id:r.id,decision:'approve'});assert.equal(a.transaction.network,'-3');assert.equal(a.transaction.from,treasury);assert.equal(a.transaction.messages[0].amount,'1000000000');await assert.rejects(f.service.review(actor,{id:r.id,decision:'approve'}),{status:409});await assert.rejects(f.service.confirm(actor,{id:r.id}),{status:409});assert.equal((await f.service.row(f.uid)).status,'approved');f.time(CHALLENGE.end+12000);f.w.rpc=async()=>[receipt(r)];const paid=await f.service.confirm(actor,{id:r.id});assert.equal(paid.status,'paid');assert.match(paid.tx_hash,/^[a-f0-9]{64}$/);assert.equal((await f.service.confirm(actor,{id:r.id})).tx_hash,paid.tx_hash);});
test('reject fake hashes, bounced/failed/wrong amount, sender, destination, comment and old receipts',async t=>{const f=await setup(t),r=await f.service.request(f.uid);for(const change of [{bounced:true},{aborted:true},{success:false},{amount:'1'},{src:address},{dest:treasury},{comment:'wrong'},{now:1}])assert.equal(findReceipt([receipt(r,change)],r),null);assert.equal(findReceipt([{data:'invalid',transaction_id:{hash:'fake'}}],r),null);assert.ok(findReceipt([receipt(r)],r));});
test('rejected requests retain reason and cannot be paid or duplicated',async t=>{const f=await setup(t),r=await f.service.request(f.uid);await f.service.review(actor,{id:r.id,decision:'reject',note:'Eligibility review failed'});assert.equal((await f.service.request(f.uid)).status,'rejected');await assert.rejects(f.service.confirm(actor,{id:r.id}),{status:409});});
test('pilot disabled by default and refuses mainnet payouts',async t=>{const f=await setup(t);const disabled=new TonWithdrawals(f.s,{},f.w);assert.deepEqual(await disabled.status(f.uid),{enabled:false});await assert.rejects(disabled.request(f.uid),{status:404});assert.throws(()=>new TonWithdrawals(f.s,{}, {network:'mainnet'},{enabled:true}),/testnet-only/);const wallet=await WalletService.open(f.s,{network:'testnet'});assert.equal(wallet.chain,'-3');assert.match(wallet.rpcUrl,/testnet/);});

test('non-bouncing credit to undeployed wallet reconciles despite skipped compute',async t=>{
 const f=await setup(t),r=await f.service.request(f.uid);
 await f.service.review(actor,{id:r.id,decision:'approve'});
 const credited=receipt(r,{undeployed:true,aborted:true});
 assert.ok(findReceipt([credited],r));
 for(const change of [{credit:'0'},{credit:'999999999'},{reason:'no-gas'},{bounce:true},{bounced:true},{comment:'wrong'},{src:address}]){
 assert.equal(findReceipt([receipt(r,{undeployed:true,aborted:true,...change})],r),null);
 }
 f.w.rpc=async()=>[credited];
 assert.equal((await f.service.confirm(actor,{id:r.id})).status,'paid');
 assert.equal((await f.service.confirm(actor,{id:r.id})).status,'paid');
});

test('user reward status automatically reconciles credited transfer without admin confirmation',async t=>{
 const f=await setup(t),r=await f.service.request(f.uid);await f.service.review(actor,{id:r.id,decision:'approve'});
 let calls=0;f.w.rpc=async()=>{calls++;return [receipt(r,{undeployed:true,aborted:true})];};
 const result=await f.service.status(f.uid);assert.equal(result.withdrawal.status,'paid');assert.ok(result.withdrawal.tx_hash);
 await f.service.status(f.uid);assert.equal(calls,1);
});
test('status checks throttle unmatched receipts and never infer payment from balance',async t=>{
 const f=await setup(t),r=await f.service.request(f.uid);await f.service.review(actor,{id:r.id,decision:'approve'});
 let calls=0;f.w.rpc=async()=>{calls++;return [];};
 assert.equal((await f.service.status(f.uid)).withdrawal.status,'approved');await f.service.status(f.uid);assert.equal(calls,1);
 f.time(CHALLENGE.end+12000);await f.service.status(f.uid);assert.equal(calls,2);
});
test('partial rewards reserve exact amounts, reject excess and allow remaining withdrawal',async t=>{
 const f=await setup(t);for(const amount of ['0','-1','1.000000001','NaN','0.0000000001'])await assert.rejects(f.service.request(f.uid,{amount,requestKey:'invalid-request-1234'}),{status:400});
 const r=await f.service.request(f.uid,{amount:'0.4',requestKey:'partial-request-1234'});assert.equal(r.amount,'400000000');
 assert.equal((await f.service.request(f.uid,{amount:'0.4',requestKey:'partial-request-1234'})).id,r.id);
 assert.equal((await f.service.status(f.uid)).available,'0.6');
 await assert.rejects(f.service.request(f.uid,{amount:'0.6',requestKey:'next-request-12345'}),{status:409});
 await f.service.review(actor,{id:r.id,decision:'approve'});f.w.rpc=async()=>[receipt(r)];await f.service.confirm(actor,{id:r.id});
 await assert.rejects(f.service.request(f.uid,{amount:'0.7',requestKey:'next-request-12345'}),{status:400});
 const next=await f.service.request(f.uid,{amount:'0.6',requestKey:'next-request-12345'});assert.notEqual(next.id,r.id);assert.equal(next.amount,'600000000');assert.equal((await f.service.status(f.uid)).available,'0');
});
test('legacy single-withdrawal schema migrates without losing paid receipts',async t=>{
 const f=await setup(t),r=await f.service.request(f.uid);await f.service.review(actor,{id:r.id,decision:'approve'});f.w.rpc=async()=>[receipt(r)];const paid=await f.service.confirm(actor,{id:r.id});
 await f.s.db.exec('ALTER TABLE ton_withdrawals RENAME TO original_rows');
 const schema=(await f.s.db.prepare("SELECT sql FROM sqlite_master WHERE name='original_rows'").get()).sql.replace('"original_rows"','ton_withdrawals').replace('request_key TEXT UNIQUE','UNIQUE(user_id,campaign,network)');
 await f.s.db.exec(schema);const cols=(await f.s.db.prepare('PRAGMA table_info(ton_withdrawals)').all()).map(c=>c.name).join(',');await f.s.db.exec(`INSERT INTO ton_withdrawals (${cols}) SELECT ${cols} FROM original_rows; DROP TABLE original_rows;`);
 await f.service.initialize();const saved=await f.service.row(f.uid);assert.equal(saved.status,'paid');assert.equal(saved.tx_hash,paid.tx_hash);assert.equal((await f.service.status(f.uid)).available,'0');
});
