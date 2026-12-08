import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {rememberReferral,createReferralService} from '../src/referrals.js';
import {handleTelegramUpdate} from '../src/telegram.js';
import {setSubscription,notificationSettings,flushNotifications,enqueueNotification} from '../src/notifications.js';
import {complete,pass} from './helpers.js';

async function fixture(t){let now=100000;const store=await Store.open(':memory:',()=>now);t.after(()=>store.close());let n=0;
  const user=async(id,startParam='')=>{const a=await store.telegram({id:String(id),firstName:'Private Legal Name',replayKey:'replay-'+(++n),startParam});return {id:await store.authenticate(a.token),profile:a.profile};};
  return {store,user,advance:ms=>now+=ms};
}
test('bot start remembers the first invite and applies it automatically after signed Telegram login',async t=>{
  const {store,user}=await fixture(t),owner=await user(101),other=await user(102);
  await setSubscription(store,'101',true);
  const start={update_id:1,message:{text:'/start ref_'+owner.profile.referralCode,chat:{type:'private',id:103},from:{id:103,is_bot:false}}};
  await handleTelegramUpdate(start,{store,botToken:'fixture',botUsername:'pruvo_app_bot',origin:'https://pruvo.example',fetcher:async()=>({json:async()=>({ok:true})})});
  await rememberReferral(store,103,'ref_'+other.profile.referralCode);
  const friend=await user(103);
  assert.equal((await store.db.prepare('SELECT referrer_id FROM users WHERE id=?').get(friend.id)).referrer_id,owner.id);
  assert.equal((await store.db.prepare('SELECT COUNT(*) AS n FROM telegram_referral_intents').get()).n,0);
  assert.equal((await store.db.prepare('SELECT COUNT(*) AS n FROM telegram_outbox').get()).n,1);
  await pass(store,friend.id);await assert.rejects(()=>pass(store,friend.id),{status:409});
  assert.equal((await store.profile(owner.id)).referrals,1);
  assert.equal((await store.profile(owner.id)).points,2725);
  const events=await store.db.prepare('SELECT * FROM telegram_outbox').all();assert.equal(events.length,2);
  assert.ok(events.every(e=>!e.body.includes('Private Legal Name')));
  assert.match(events.find(e=>e.event_key.startsWith('referral-qualified')).body,/\+200/);
});
test('forged, expired and existing-user invites cannot reassign rewards',async t=>{
  const f=await fixture(t),owner=await f.user(101);
  await rememberReferral(f.store,102,'ref_bad');await rememberReferral(f.store,102,'ref_0000000000000000');
  assert.equal((await f.store.db.prepare('SELECT COUNT(*) AS n FROM telegram_referral_intents').get()).n,0);
  await rememberReferral(f.store,102,'ref_'+owner.profile.referralCode);f.advance(8*86400000);
  const friend=await f.user(102);assert.equal((await f.store.db.prepare('SELECT referrer_id FROM users WHERE id=?').get(friend.id)).referrer_id,null);
  await rememberReferral(f.store,102,'ref_'+owner.profile.referralCode);await f.user(102,'ref_'+owner.profile.referralCode);
  assert.equal((await f.store.db.prepare('SELECT referrer_id FROM users WHERE id=?').get(friend.id)).referrer_id,null);
  await rememberReferral(f.store,101,'ref_'+owner.profile.referralCode);
  assert.equal((await f.store.db.prepare('SELECT COUNT(*) AS n FROM telegram_referral_intents').get()).n,0);
});
test('native invite contains a launch button and the server-owned referral code',async t=>{
  const f=await fixture(t),owner=await f.user(101);await complete(f.store,owner.id);
  let main=false,saved;
  const service=createReferralService({store:f.store,botToken:'fixture',botUsername:'pruvo_app_bot',origin:'https://pruvo.example',fetcher:async(url,request)=>({json:async()=>{
    if(url.endsWith('/getMe'))return {ok:true,result:{username:'pruvo_app_bot',has_main_web_app:main}};
    saved=JSON.parse(request.body);return {ok:true,result:{id:'prepared-1',expiration_date:999999}};
  }})});
  const fallback=await service.invite(owner.id);assert.equal(new URL(fallback.link).searchParams.get('startapp'),'ref_u_'+(await f.store.profile(owner.id)).username);assert.ok(!fallback.text.includes('vercel'));
  main=true;f.advance(61000);const prepared=await service.prepare(owner.id);
  assert.equal(prepared.id,'prepared-1');assert.equal(saved.user_id,101);
  assert.equal(new URL(saved.result.reply_markup.inline_keyboard[0][0].url).searchParams.get('startapp'),'ref_u_'+(await f.store.profile(owner.id)).username);
  assert.equal(saved.result.type,'photo');
  assert.equal(saved.result.photo_url,'https://pruvo.example/pruvo-invite-logo.jpg');
  assert.equal(saved.result.caption,fallback.text+'\n'+fallback.link);
  assert.ok(saved.result.caption.length<1024);
  assert.ok(!saved.result.input_message_content);
  const guest=await f.store.sandbox();const uid=await f.store.authenticate(guest.token);await complete(f.store,uid);await assert.rejects(()=>service.invite(uid),{status:403});
});
test('notification preferences gate delivery, deduplicate events and cancel queued messages',async t=>{
  const f=await fixture(t),owner=await f.user(101);
  assert.equal((await notificationSettings(f.store,owner.id)).enabled,true);
  assert.equal((await notificationSettings(f.store,owner.id)).enabled,true);
  await setSubscription(f.store,'101',true,55);
  await enqueueNotification(f.store,owner.id,'b','New referral');await enqueueNotification(f.store,owner.id,'b','Duplicate');
  let calls=0;const options={store:f.store,botToken:'fixture',origin:'https://pruvo.example',fetcher:async(url,request)=>{calls++;const data=JSON.parse(request.body);assert.equal(data.message_thread_id,55);assert.equal(data.chat_id,101);return {json:async()=>({ok:true})};}};
  await Promise.all([flushNotifications(options),flushNotifications(options)]);assert.equal(calls,1);
  await enqueueNotification(f.store,owner.id,'c','Should be cancelled');await notificationSettings(f.store,owner.id,false);await flushNotifications(options);assert.equal(calls,1);
  assert.equal((await notificationSettings(f.store,owner.id)).enabled,false);
});
test('failed notification delivery retains a lease and respects Telegram retry intervals',async t=>{
  const f=await fixture(t),owner=await f.user(101);await setSubscription(f.store,'101',true);await enqueueNotification(f.store,owner.id,'retry','Message');
  let calls=0,mode='timeout';const options={store:f.store,botToken:'fixture',origin:'https://pruvo.example',fetcher:async()=>{calls++;if(mode==='timeout')throw Error();return {json:async()=>mode==='rate'?{ok:false,error_code:429,parameters:{retry_after:90}}:mode==='blocked'?{ok:false,error_code:403}:{ok:true}};}};
  await flushNotifications(options);await flushNotifications(options);assert.equal(calls,1);
  f.advance(30001);mode='rate';await flushNotifications(options);f.advance(60000);await flushNotifications(options);assert.equal(calls,2);
  f.advance(30001);mode='ok';await flushNotifications(options);assert.equal(calls,3);
  await enqueueNotification(f.store,owner.id,'blocked','Blocked');mode='blocked';await flushNotifications(options);
  assert.equal((await notificationSettings(f.store,owner.id)).enabled,true);
  assert.equal((await notificationSettings(f.store,owner.id)).deliveryAvailable,false);
});
test('privacy launches inside the Mini App, stop pauses updates and ordinary messages remain ignored',async t=>{
  const f=await fixture(t);const sent=[];const options={store:f.store,botToken:'fixture',botUsername:'pruvo_app_bot',origin:'https://pruvo.example',fetcher:async(url,request)=>{sent.push(JSON.parse(request.body));return {json:async()=>({ok:true})};}};
  let id=0;for(const text of ['/start','/privacy','/open','hello','/stop'])await handleTelegramUpdate({update_id:++id,message:{text,chat:{type:'private',id:101},from:{id:101,is_bot:false}}},options);
  assert.equal(sent.length,4);assert.equal(sent[1].reply_markup.inline_keyboard[0][0].web_app.url,'https://pruvo.example/?view=privacy');
  assert.equal((await f.store.db.prepare('SELECT enabled FROM telegram_subscribers WHERE telegram_id=?').get('101')).enabled,0);
});

test('Telegram write permission events save subscribers and preserve explicit stop',async t=>{
 const f=await fixture(t);const event={update_id:990,message:{chat:{type:'private',id:101},from:{id:101},write_access_allowed:{from_request:true}}};
 const opts={store:f.store,botToken:'test',botUsername:'pruvo_app_bot',origin:'https://example.com',fetcher:()=>{throw Error('No message should be sent');}};
 await handleTelegramUpdate(event,opts);assert.equal((await f.store.db.prepare('SELECT enabled FROM telegram_subscribers WHERE telegram_id=?').get('101')).enabled,1);
 await setSubscription(f.store,'101',false);await handleTelegramUpdate(event,opts);
 assert.equal((await f.store.db.prepare('SELECT enabled FROM telegram_subscribers WHERE telegram_id=?').get('101')).enabled,0);
});

test('default-on persists across delivery failure, app sign-in and bot start; only user action turns preference off',async t=>{
 const f=await fixture(t),u=await f.user(999);
 assert.equal((await notificationSettings(f.store,u.id)).enabled,true);
 await notificationSettings(f.store,u.id,false);
 await f.user(999);
 await handleTelegramUpdate({update_id:123,message:{text:'/start',chat:{type:'private',id:999},from:{id:999,is_bot:false}}},{store:f.store,botToken:'test',botUsername:'pruvo_app_bot',origin:'https://pruvo.example',fetcher:async()=>({json:async()=>({ok:true})})});
 assert.equal((await notificationSettings(f.store,u.id)).enabled,false);
 await notificationSettings(f.store,u.id,true);assert.equal((await notificationSettings(f.store,u.id)).enabled,true);
});
