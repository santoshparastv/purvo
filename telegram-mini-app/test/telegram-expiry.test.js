import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {rememberSent,DAY,drain} from '../src/telegram-expiry.js';
test('only confirmed outgoing private messages expire after a day, with retries and no duplicate deletion',async t=>{
 let now=1000000;
 const store=await Store.open(':memory:',()=>now);t.after(()=>store.close());
 const msg={chat:{id:55,type:'private'},message_id:31,date:now/1000};
 for(const recipient of [55,55,56])await rememberSent(store,recipient,msg);
 await rememberSent(store,55,{...msg,message_id:0});
 const calls=[];
 const run=()=>drain(store.db,'fake',async(url,opts)=>{calls.push(JSON.parse(opts.body));return {json:async()=>calls.length===1?{error_code:429,parameters:{retry_after:80}}:{ok:true}}},()=>now);
 now+=DAY-1;assert.equal(await run(),0);
 now++;assert.equal(await run(),1);
 now+=79000;assert.equal(await run(),0);
 now+=1000;assert.equal(await run(),1);assert.equal(await run(),0);
 assert.deepEqual(calls,[{chat_id:'55',message_id:31},{chat_id:'55',message_id:31}]);
});
