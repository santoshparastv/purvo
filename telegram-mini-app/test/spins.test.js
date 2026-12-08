import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
import { complete } from './helpers.js';
const epoch = Date.parse('2026-11-17T12:00:00Z');
async function setup(t) {
  let now = epoch;
  const store = await Store.open(':memory:', () => now);
  t.after(async () => await store.close());
  const account = await store.sandbox(),
    uid = await store.authenticate(account.token);
  await complete(store, uid);
  return {
    store,
    uid,
    token: account.token,
    advance: ms => now += ms
  };
}
async function watch(ctx) {
  const {
      store,
      uid,
      token,
      advance
    } = ctx,
    ad = await store.startSpinAd(uid, token);
  await store.spinAdProgress(uid, token, {
    id: ad.id,
    sequence: 0,
    position: 0,
    playing: true
  });
  let result;
  for (let i = 1; i <= 30; i++) {
    advance(1000);
    result = await store.spinAdProgress(uid, token, {
      id: ad.id,
      sequence: i,
      position: i,
      playing: true
    });
  }
  assert.equal(result.complete, true);
  return ad;
}
test('one free spin plus four separately watched ads; a sixth spin and replayed ad are rejected', async t => {
  const ctx = await setup(t),
    {
      store,
      uid,
      token
    } = ctx;
  assert.equal((await store.spin(uid)).awarded, true);
  assert.equal((await store.profile(uid)).spinsToday, 1);
  await assert.rejects(async () => await store.spin(uid, {
    slot: 2
  }, token), {
    status: 403
  });
  let previous;
  for (let slot = 2; slot <= 5; slot++) {
    if (previous) await assert.rejects(async () => await store.spin(uid, {
      slot,
      adId: previous.id
    }, token), {
      status: 409
    });
    const ad = await watch(ctx),
      data = {
        slot,
        day: ad.day,
        adId: ad.id
      };
    const result = await store.spin(uid, data, token);
    assert.equal(result.awarded, true);
    assert.equal((await store.spin(uid, data, token)).awarded, false);
    assert.equal((await store.profile(uid)).spinsToday, slot);
    previous = ad;
  }
  assert.equal((await store.profile(uid)).spinClaimed, true);
  assert.equal((await store.profile(uid)).spinsRemaining, 0);
  await assert.rejects(async () => await store.spin(uid, {
    slot: 6
  }, token), {
    status: 409
  });
  await assert.rejects(async () => await store.startSpinAd(uid, token), {
    status: 409
  });
  assert.equal((await store.history(uid)).filter(e => e.type === 'spin').length, 5);
});
test('elapsed time alone, skipping, forged playback, wrong sessions and stale updates cannot unlock an ad', async t => {
  const ctx = await setup(t),
    {
      store,
      uid,
      token,
      advance
    } = ctx;
  await store.spin(uid);
  const ad = await store.startSpinAd(uid, token);
  await assert.rejects(async () => await store.spinAdProgress(uid, token, {
    id: ad.id,
    sequence: 0,
    position: 30,
    playing: true
  }), {
    status: 409
  });
  advance(31000);
  await assert.rejects(async () => await store.spin(uid, {
    slot: 2,
    adId: ad.id
  }, token), {
    status: 403
  });
  await assert.rejects(async () => await store.spinAdProgress(uid, await store.issueSession(uid), {
    id: ad.id,
    sequence: 0,
    position: 0,
    playing: true
  }), {
    status: 409
  });
  const other = await store.authenticate((await store.sandbox()).token);
  await complete(store, other);
  await assert.rejects(async () => await store.spinAdProgress(other, token, {
    id: ad.id,
    sequence: 0,
    position: 0,
    playing: true
  }), {
    status: 409
  });
  await store.spinAdProgress(uid, token, {
    id: ad.id,
    sequence: 0,
    position: 0,
    playing: true
  });
  advance(1000);
  const first = await store.spinAdProgress(uid, token, {
    id: ad.id,
    sequence: 1,
    position: 1,
    playing: true
  });
  assert.equal(first.watchedSeconds, 1);
  assert.equal((await store.spinAdProgress(uid, token, {
    id: ad.id,
    sequence: 1,
    position: 2,
    playing: true
  })).watchedSeconds, 1);
  await assert.rejects(async () => await store.spinAdProgress(uid, token, {
    id: ad.id,
    sequence: 2,
    position: 30,
    playing: true
  }), {
    status: 409
  });
});
test('paused time does not count; completed ads survive refresh but new days and expired sessions do not', async t => {
  const ctx = await setup(t),
    {
      store,
      uid,
      token,
      advance
    } = ctx;
  await store.spin(uid);
  const ad = await store.startSpinAd(uid, token);
  await store.spinAdProgress(uid, token, {
    id: ad.id,
    sequence: 0,
    position: 0,
    playing: false
  });
  advance(60000);
  assert.equal((await store.spinAdProgress(uid, token, {
    id: ad.id,
    sequence: 1,
    position: 0,
    playing: false
  })).watchedSeconds, 0);
  const completed = await watch(ctx);
  assert.equal((await store.startSpinAd(uid, token)).id, completed.id);
  assert.equal((await store.startSpinAd(uid, token)).complete, true);
  advance(86400000);
  assert.equal((await store.profile(uid)).spinsToday, 0);
  await assert.rejects(async () => await store.spin(uid, {
    slot: 2,
    day: completed.day,
    adId: completed.id
  }, token), {
    status: 409
  });
  await store.spin(uid);
  await assert.rejects(async () => await store.spin(uid, {
    slot: 2,
    adId: completed.id
  }, token), {
    status: 409
  });
  const expiring = await store.startSpinAd(uid, token);
  advance(600001);
  await assert.rejects(async () => await store.spinAdProgress(uid, token, {
    id: expiring.id,
    sequence: 0,
    position: 0,
    playing: true
  }), {
    status: 409
  });
});
test('legacy daily spin migrates as slot one without awarding again and persists across restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pruvo-spins-'));
  t.after(() => rmSync(dir, {
    recursive: true,
    force: true
  }));
  const path = join(dir, 'db.sqlite');
  let store = await Store.open(path, () => epoch),
    auth = await store.sandbox(),
    uid = await store.authenticate(auth.token);
  await complete(store, uid);
  await store.grant(uid, `spin:${uid}:2026-11-17`, 'spin', 100);
  await store.db.exec('DROP TABLE spin_claims; DROP TABLE spin_ads; PRAGMA user_version=4;');
  await store.close();
  store = await Store.open(path, () => epoch);
  assert.equal((await store.profile(uid)).spinsToday, 1);
  assert.equal((await store.profile(uid)).spinsRemaining, 4);
  assert.equal((await store.spin(uid)).awarded, false);
  assert.equal((await store.profile(uid)).points, 2600);
  await store.close();
});

test('five spins award inviter 100 per friend per UTC day, without replay or second-level bonuses',async t=>{
 const ctx=await setup(t),s=ctx.store;
 let n=8000;
 async function user(ref=''){
  const auth=await s.telegram({id:String(++n),firstName:'Member',replayKey:'spin-team-'+n,startParam:ref?'ref_'+ref:''});
  const id=await s.authenticate(auth.token);await complete(s,id);return {id,token:auth.token,code:auth.profile.referralCode};
 }
 const grand=await user(),owner=await user(grand.code),friend=await user(owner.code),friend2=await user(owner.code),unreferred=await user();
 async function finish(u){
  const c={...ctx,uid:u.id,token:u.token};
  await s.spin(u.id);
  for(let slot=2;slot<=5;slot++){
   const ad=await watch(c),data={slot,day:ad.day,adId:ad.id};
   if(slot===5&&u.id===friend.id)assert.equal((await s.profile(owner.id)).referralRewards.spinBonusPoints,ad.day==='2026-11-17'?0:300);
   await s.spin(u.id,data,u.token);
   if(slot===5)await Promise.all([s.spin(u.id,data,u.token),s.spin(u.id,data,u.token)]);
  }
 }
 await finish(friend);let p=await s.profile(owner.id);assert.equal(p.referralRewards.spinBonusPoints,100);assert(p.referralRewards.sharePoints>0);
 assert.equal((await s.profile(grand.id)).referralRewards.spinBonusPoints,0);
 await finish(friend2);assert.equal((await s.profile(owner.id)).referralRewards.spinBonusPoints,200);
 await finish(unreferred);assert.equal((await s.profile(owner.id)).referralRewards.spinBonusPoints,200);
 ctx.advance(86400000);
 await finish(friend2);assert.equal((await s.profile(owner.id)).referralRewards.spinBonusPoints,300);
 await finish(friend);p=await s.profile(owner.id);assert.equal(p.referralRewards.spinBonusPoints,400);
 assert.equal(p.referralRewards.totalPoints,p.referralRewards.bonusPoints+p.referralRewards.sharePoints+400);
 assert.equal((await s.history(owner.id)).filter(r=>r.type==='referral_spin_daily').length,4);
});

test('revealed rewards persist without credit, cannot reroll, and claim exactly once',async t=>{
  const ctx=await setup(t),{store,uid,token}=ctx;
  const before=await store.profile(uid);
  const first=await store.prepareSpin(uid),again=await store.prepareSpin(uid);
  assert.equal(first.profile.pendingSpin.reward,again.profile.pendingSpin.reward);
  assert.equal(first.profile.spinsToday,0);
  assert.equal(first.profile.points,before.points);
  const pending=first.profile.pendingSpin;
  const claimed=await store.spin(uid,{day:pending.day,slot:pending.slot},token);
  assert.equal(claimed.reward,pending.reward);assert.equal(claimed.profile.pendingSpin,null);
  assert.equal((await store.spin(uid,{day:pending.day,slot:pending.slot},token)).awarded,false);
  const next=await store.prepareSpin(uid);
  await assert.rejects(store.spin(uid,{day:next.profile.spinDay,slot:2},token),{status:403});
  assert.equal((await store.profile(uid)).pendingSpin.reward,next.profile.pendingSpin.reward);
  const ad=await watch(ctx);
  const paid=await store.spin(uid,{day:next.profile.spinDay,slot:2,adId:ad.id},token);
  assert.equal(paid.reward,next.profile.pendingSpin.reward);
});
