import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {Store} from '../src/store.js';
import {createApp} from '../src/server.js';
import {handleTelegramUpdate, webhookSecret, verifyWebhook} from '../src/telegram.js';

const token='123456:fixture-only', origin='https://pruvo.example';
const update=(id=1)=>({update_id:id,message:{text:'/start',chat:{id:123,type:'private'},from:{id:123,is_bot:false}}});
async function fixture(t,fetcher){
  let time=100000;
  const store=await Store.open(':memory:',()=>time);t.after(()=>store.close());
  const options={store,botToken:token,botUsername:'pruvo_app_bot',origin,fetcher};
  return {store,handle:value=>handleTelegramUpdate(value,options),advance:ms=>time+=ms};
}
test('webhook secret requires an exact bot-specific credential',()=>{
  assert.match(webhookSecret(token),/^[A-Za-z0-9_-]{43}$/);
  verifyWebhook(webhookSecret(token),token);
  for(const value of [undefined,'',token,webhookSecret('different'),['array']])assert.throws(()=>verifyWebhook(value,token),{status:401});
  assert.throws(()=>verifyWebhook(webhookSecret(''),''),{status:401});
});
test('start sends a launch button in the original topic and deduplicates completed updates',async t=>{
  const sent=[];
  const f=await fixture(t,async(url,request)=>{assert.equal(url,`https://api.telegram.org/bot${token}/sendMessage`);sent.push(JSON.parse(request.body));return {json:async()=>({ok:true})};});
  const event=update();event.message.text='/start@PRUVO_APP_BOT referral';event.message.is_topic_message=true;event.message.message_thread_id=24;
  await f.handle(event);await f.handle(event);
  assert.equal(sent.length,1);assert.equal(sent[0].chat_id,123);assert.equal(sent[0].message_thread_id,24);
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].web_app.url,origin);
  assert.match(sent[0].text,/Welcome to PRUVO/);
  assert.ok(sent[0].text.includes('https://x.com/pruvo_app'));
  assert.ok(sent[0].text.includes('https://pruvoapp.xyz'));
  assert.ok(sent[0].text.includes('/stop pauses them'));
  assert.deepEqual(Object.keys(await f.store.db.prepare('SELECT * FROM telegram_updates').get()).sort(),['completed_at','owner','retry_at','update_id']);
});
test('unrelated messages, other bots and group starts never send replies',async t=>{
  let sent=0;const f=await fixture(t,async()=>{sent++;return {json:async()=>({ok:true})};});
  for(const text of ['hello','/starter','/start@other_bot']){const value=update();value.message.text=text;await f.handle(value);}
  const group=update();group.message.chat.type='group';await f.handle(group);
  const bot=update();bot.message.from.is_bot=true;await f.handle(bot);
  await f.handle({update_id:1,edited_message:update().message});
  await assert.rejects(()=>f.handle({}),{status:400});assert.equal(sent,0);
});
test('concurrent delivery, ambiguous failures and Telegram rate limits retain retry leases',async t=>{
  let sent=0, mode='timeout', resolve;
  const f=await fixture(t,async()=>{sent++;if(mode==='timeout')throw Error('network');if(mode==='rate')return {json:async()=>({ok:false,error_code:429,parameters:{retry_after:90}})};if(mode==='wait')await new Promise(r=>resolve=r);return {json:async()=>({ok:true})};});
  await assert.rejects(()=>f.handle(update()),{status:503});
  await assert.rejects(()=>f.handle(update()),{status:503});assert.equal(sent,1);
  f.advance(45001);mode='rate';await assert.rejects(()=>f.handle(update()),{status:503});
  f.advance(60000);await assert.rejects(()=>f.handle(update()),{status:503});assert.equal(sent,2);
  f.advance(30001);mode='wait';const first=f.handle(update());
  while(!resolve)await new Promise(r=>setImmediate(r));
  await assert.rejects(()=>f.handle(update()),{status:503});resolve();await first;
  await f.handle(update());assert.equal(sent,3);
});
test('a blocked bot is acknowledged without repeated delivery attempts',async t=>{
  let calls=0;const f=await fixture(t,async()=>{calls++;return {json:async()=>({ok:false,error_code:403})};});
  await f.handle(update());await f.handle(update());assert.equal(calls,1);
});
test('webhook HTTP route authenticates without browser cookies or Origin',async t=>{
  let calls=0;
  const {server,store}=await createApp({botToken:token,botUsername:'pruvo_app_bot',origin,production:true,accessMode:'public',fetcher:async()=>{calls++;return {json:async()=>({ok:true})};}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await store.close();});
  const base=`http://127.0.0.1:${server.address().port}`;
  const send=(path,secret,data=update())=>new Promise((resolve,reject)=>{
    const req=request(base+path,{method:'POST',headers:{host:'pruvo.example','content-type':'application/json',...(secret?{'x-telegram-bot-api-secret-token':secret}:{})}},res=>{res.resume();res.on('end',()=>resolve({status:res.statusCode}));});
    req.on('error',reject);req.end(JSON.stringify(data));
  });
  assert.equal((await send('/api/telegram/webhook')).status,401);
  assert.equal((await send('/api/telegram/webhook','wrong')).status,401);
  assert.equal((await send('/api/telegram/webhook',webhookSecret(token))).status,200);
  assert.equal((await send('/api/telegram/webhook',webhookSecret(token))).status,200);
  assert.equal((await send('/api/telegram/webhook',webhookSecret(token),{...update(2),padding:'x'.repeat(17000)})).status,413);
  assert.equal((await send('/api/daily',webhookSecret(token),{})).status,403);
  assert.equal(calls,1);
});

test('anonymous poll totals replace older votes and ignore repeated or delayed updates',async t=>{
 const {store,handle}=await fixture(t);
 const vote=(id,n)=>handle({update_id:id,poll:{id:'p',is_anonymous:true,question:'Next?',total_voter_count:1,options:[{text:'A',voter_count:n},{text:'B',voter_count:1-n}]}});
 await vote(10,1);await vote(11,0);await vote(11,0);await vote(10,1);
 const row=await store.db.prepare('SELECT * FROM telegram_poll_totals WHERE poll_id=?').get('p');
 assert.equal(row.total_voters,1);assert.deepEqual(JSON.parse(row.options_json).map(o=>o.votes),[0,1]);
});
