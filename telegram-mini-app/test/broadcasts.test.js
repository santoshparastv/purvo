import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {Market} from '../src/market.js';
import {Broadcasts} from '../src/broadcasts.js';
import {setSubscription} from '../src/notifications.js';
const admin={role:'admin'},key='broadcast-test-request-001';
async function fixture(t){
 let now=100000,mode='ok';const sent=[];
 const store=await Store.open(':memory:',()=>now);t.after(()=>store.close());
 const broadcasts=new Broadcasts(store,new Market(store),{botToken:'test',origin:'https://example.com',fetcher:async(url,request)=>{sent.push(JSON.parse(request.body));return {json:async()=>mode==='ok'?{ok:true}:mode==='blocked'?{ok:false,error_code:403}:mode==='rate'?{ok:false,error_code:429,parameters:{retry_after:120}}:{ok:false,error_code:500}};}});
 await broadcasts.initialize();return {store,broadcasts,sent,advance:()=>now+=60001,mode:value=>mode=value};
}
test('broadcast requires admin, validates text and deduplicates concurrent submissions',async t=>{
 const f=await fixture(t);await setSubscription(f.store,'101',true);await setSubscription(f.store,'102',false);
 await assert.rejects(()=>f.broadcasts.report({role:'brand'}),{status:403});
 await assert.rejects(()=>f.broadcasts.create({role:'brand'},{message:'hello',requestKey:key}),{status:403});
 await assert.rejects(()=>f.broadcasts.process({role:'brand'}),{status:403});
 for(const message of ['', ' '.repeat(4),'x'.repeat(4001)])await assert.rejects(()=>f.broadcasts.create(admin,{message,requestKey:key}),{status:400});
 await Promise.all([f.broadcasts.create(admin,{message:'Hello <team>',requestKey:key}),f.broadcasts.create(admin,{message:'Hello <team>',requestKey:key})]);
 await assert.rejects(()=>f.broadcasts.create(admin,{message:'Different',requestKey:key}),{status:409});
 let r=await f.broadcasts.report(admin);assert.equal(r.history.length,1);assert.equal(r.history[0].total,1);
 await Promise.all([f.broadcasts.process(admin),f.broadcasts.process(admin)]);
 assert.equal(f.sent.length,1);assert.equal(f.sent[0].text,'Hello <team>');assert.equal(f.sent[0].parse_mode,undefined);
 r=await f.broadcasts.report(admin);assert.equal(r.history[0].sent,1);
});
test('broadcast respects opt-outs after queueing and blocked users',async t=>{
 const f=await fixture(t);await setSubscription(f.store,'101',true);await setSubscription(f.store,'102',true);
 await f.broadcasts.create(admin,{message:'Update',requestKey:key});await setSubscription(f.store,'101',false);f.mode('blocked');
 const r=await f.broadcasts.process(admin);assert.equal(r.history[0].skipped,2);assert.equal(f.sent.length,1);assert.equal(r.eligible,0);
});
test('rate limits defer delivery and failures eventually finish',async t=>{
 const f=await fixture(t);await setSubscription(f.store,'101',true);await f.broadcasts.create(admin,{message:'Update',requestKey:key});
 f.mode('rate');await f.broadcasts.process(admin);f.advance();await f.broadcasts.process(admin);assert.equal(f.sent.length,1);
 f.advance();f.mode('error');for(let i=0;i<4;i++){await f.broadcasts.process(admin);f.advance();}
 const r=await f.broadcasts.report(admin);assert.equal(r.history[0].failed,1);assert.equal(r.history[0].pending,0);
});

test('saved Mini App users without subscription records are included once, paused users excluded',async t=>{
 const f=await fixture(t);
 for(const id of ['201','202','203'])await f.store.telegram({id,firstName:'User',startParam:'',replayKey:'app-'+id});
 await f.store.db.prepare('DELETE FROM telegram_subscribers WHERE telegram_id=?').run('201');
 await setSubscription(f.store,'202',true);await setSubscription(f.store,'203',false);
 const before=await f.broadcasts.report(admin);assert.equal(before.eligible,2);assert.equal(before.unknown,1);assert.equal(before.unavailable,1);
 await f.broadcasts.create(admin,{message:'App announcement',requestKey:key});
 const result=await f.broadcasts.process(admin);assert.equal(result.history[0].sent,2);assert.deepEqual(f.sent.map(x=>x.chat_id).sort(),['201','202']);
});
test('signed write access auto-saves subscribers without overriding opt-out',async t=>{
 const f=await fixture(t);
 await f.store.telegram({id:'301',firstName:'User',startParam:'',replayKey:'signed-permission-1',allowsWrite:true});
 assert.equal((await f.broadcasts.report(admin)).unknown,0);
 await setSubscription(f.store,'301',false);
 await f.store.telegram({id:'301',firstName:'User',startParam:'',replayKey:'signed-permission-2',allowsWrite:true});
 assert.equal((await f.broadcasts.report(admin)).eligible,0);
});

test('extend the original broadcast sends only missing recipients and never repeats sent users',async t=>{
 const f=await fixture(t);await setSubscription(f.store,'401',true);
 await f.broadcasts.create(admin,{message:'Original announcement',requestKey:key});await f.broadcasts.process(admin);
 await f.store.telegram({id:'402',firstName:'Later app user',startParam:'',replayKey:'later-user-402'});
 await assert.rejects(()=>f.broadcasts.extend({role:'brand'},{id:key}),{status:403});
 assert.equal((await f.broadcasts.extend(admin,{id:key})).added,1);
 assert.equal((await f.broadcasts.extend(admin,{id:key})).added,0);
 f.advance();await f.broadcasts.process(admin);
 assert.deepEqual(f.sent.map(x=>x.chat_id),['401','402']);
 const r=await f.broadcasts.report(admin);assert.equal(r.history[0].sent,2);assert.equal(r.history.length,1);
});

test('broadcast reports exact Telegram rejection without leaking token',async t=>{
 const f=await fixture(t);await setSubscription(f.store,'501',true);
 f.broadcasts.options.fetcher=async()=>({json:async()=>({ok:false,error_code:400,description:'Bad Request: chat not found'})});
 await f.broadcasts.create(admin,{message:'Update',requestKey:key});
 const r=await f.broadcasts.process(admin);assert.equal(r.history[0].failed,1);assert.deepEqual(r.history[0].errors.map(x=>({...x})),[{code:'400',reason:'Bad Request: chat not found',count:1}]);
});

test('retry preserves sent and paused users, records fresh errors and is idempotent',async t=>{
 const f=await fixture(t);for(const id of ['601','602','603'])await setSubscription(f.store,id,true);
 await f.broadcasts.create(admin,{message:'Same announcement',requestKey:key});
 f.broadcasts.options.fetcher=async(url,request)=>({json:async()=>JSON.parse(request.body).chat_id==='601'?{ok:true}:{ok:false,error_code:400,description:'Bad Request: chat not found'}});
 await f.broadcasts.process(admin);await setSubscription(f.store,'603',false);
 await assert.rejects(()=>f.broadcasts.retry({role:'brand'},{id:key,requestKey:'retry-request-001'}),{status:403});
 assert.equal((await f.broadcasts.retry(admin,{id:key,requestKey:'retry-request-001'})).queued,1);
 assert.equal((await f.broadcasts.retry(admin,{id:key,requestKey:'retry-request-001'})).queued,0);
 const calls=[];f.broadcasts.options.fetcher=async(url,request)=>{calls.push(JSON.parse(request.body).chat_id);return {json:async()=>({ok:false,error_code:400,description:'Bad Request: chat not found'})};};
 f.advance();const r=await f.broadcasts.process(admin);assert.deepEqual(calls,['602']);assert.equal(r.history[0].sent,1);assert.equal(r.history[0].failed,2);
});

const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4WQAAAAASUVORK5CYII=';
test('photo broadcasts persist uploads, use sendPhoto and reuse Telegram file IDs without resending',async t=>{
 const f=await fixture(t),calls=[];
 await setSubscription(f.store,'801',true);await setSubscription(f.store,'802',true);
 f.broadcasts.options.fetcher=async(url,request)=>{calls.push({url,body:request.body});return {json:async()=>({ok:true,result:{photo:[{file_id:'saved-photo-id'}]}})};};
 await f.broadcasts.create(admin,{message:'Join our channel',photo:png,requestKey:key});
 await f.broadcasts.create(admin,{message:'Join our channel',photo:png,requestKey:key});
 await assert.rejects(()=>f.broadcasts.create(admin,{message:'Join our channel',requestKey:key}),{status:409});
 const result=await f.broadcasts.process(admin);assert.equal(result.history[0].sent,2);assert.ok(result.history[0].has_photo);
 assert.match(calls[0].url,/\/sendPhoto$/);assert.ok(calls[0].body instanceof FormData);
 assert.equal(calls[0].body.get('caption'),'Join our channel');assert.equal(calls[0].body.get('photo').type,'image/png');
 assert.equal(JSON.parse(calls[1].body).photo,'saved-photo-id');assert.equal(JSON.parse(calls[1].body).text,undefined);
 f.advance();await f.broadcasts.process(admin);assert.equal(calls.length,2);
});
test('photo validation rejects malformed, oversized and overlong captions; photo-only is allowed',async t=>{
 const f=await fixture(t);await setSubscription(f.store,'803',true);
 for(const photo of ['https://example.com/photo.jpg','data:image/png;base64,aGVsbG8=', 'x'.repeat(2800001)])await assert.rejects(()=>f.broadcasts.create(admin,{message:'Hi',photo,requestKey:key}),{status:400});
 await assert.rejects(()=>f.broadcasts.create(admin,{message:'x'.repeat(1025),photo:png,requestKey:key}),{status:400});
 await assert.rejects(()=>f.broadcasts.create({role:'brand'},{message:'',photo:png,requestKey:key}),{status:403});
 await f.broadcasts.create(admin,{message:'',photo:png,requestKey:key});
 assert.equal((await f.broadcasts.report(admin)).history[0].body,'');
});
test('a photo cache failure never resets an accepted delivery to pending',async t=>{
 const f=await fixture(t);await setSubscription(f.store,'804',true);
 f.broadcasts.options.fetcher=async()=>({json:async()=>({ok:true,result:{photo:[{file_id:'cache-id'}]}})});
 await f.broadcasts.create(admin,{message:'Photo',photo:png,requestKey:key});
 const prepare=f.store.db.prepare;f.store.db.prepare=sql=>sql.startsWith('UPDATE broadcast_photos SET file_id')?{run:async()=>{throw Error('Cache unavailable');}}:prepare(sql);
 const report=await f.broadcasts.process(admin);assert.equal(report.history[0].sent,1);assert.equal(report.history[0].pending,0);
});
