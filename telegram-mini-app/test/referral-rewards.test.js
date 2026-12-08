import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {complete,pass} from './helpers.js';

async function fixture(t){
  const store=await Store.open(':memory:');t.after(()=>store.close());let n=0;
  const user=async ref=>{const auth=await store.telegram({id:String(++n),firstName:'Learner',replayKey:'user'+n,startParam:ref?'ref_'+ref:''});const id=await store.authenticate(auth.token);await complete(store,id);return {id,code:auth.profile.referralCode};};
  return {store,user};
}
test('progressive one-time bonuses and percentage thresholds apply when each direct friend qualifies',async t=>{
  const {store,user}=await fixture(t),owner=await user();let bonus=0,share=0;
  const bonuses=[200,300,500,700,1000,...Array(5).fill(1000),...Array(10).fill(1500),2000];
  for(let i=1;i<=21;i++){
    const friend=await user(owner.code);
    await store.daily(friend.id);
    const rate=i<=5?5:i<=10?10:15;
    share+=rate;
    assert.equal((await store.profile(owner.id)).referralRewards.sharePoints,share);
    await pass(store,friend.id);
    bonus+=bonuses[i-1];share+=500*rate/100;
    const p=await store.profile(owner.id);
    assert.equal(p.referrals,i);assert.equal(p.referralRewards.bonusPoints,bonus);assert.equal(p.referralRewards.sharePoints,share);assert.equal(p.referralRewards.ratePercent,rate);
    assert.equal(p.points,2500+bonus+share);assert.equal((await store.profile(friend.id)).points,3100);
    await assert.rejects(()=>pass(store,friend.id),{status:409});assert.equal((await store.profile(owner.id)).points,p.points);
  }
});
test('fractional shares carry exactly, replay is free of duplicates, and bonuses do not cascade',async t=>{
  const {store,user}=await fixture(t),grandparent=await user(),parent=await user(grandparent.code),child=await user(parent.code);
  await pass(store,parent.id);await pass(store,child.id);
  assert.equal((await store.profile(grandparent.id)).referralRewards.sharePoints,25);
  for(let i=0;i<4;i++){
    const result=await Promise.all([store.grant(child.id,'spin-fixture:'+i,'spin',25),store.grant(child.id,'spin-fixture:'+i,'spin',25)]);
    assert.equal(result.filter(Boolean).length,1);
    const p=await store.profile(parent.id);
    assert.equal(p.referralRewards.sharePoints,25+Math.floor((i+1)*1.25));assert.equal(p.referralRewards.remainderHundredths,((i+1)*25)%100);
  }
  assert.equal((await store.profile(grandparent.id)).referralRewards.sharePoints,25);
  assert.equal((await store.db.prepare('SELECT COUNT(*) AS n FROM referral_commissions WHERE friend_id=?').get(child.id)).n,5);
});
test('an earning uses the current tier without retroactively changing older shares',async t=>{
  const {store,user}=await fixture(t),owner=await user(),friends=[];
  for(let i=0;i<6;i++){const friend=await user(owner.code);friends.push(friend);await pass(store,friend.id);}
  assert.equal((await store.profile(owner.id)).referralRewards.sharePoints,175);
  await store.daily(friends[0].id);
  assert.equal((await store.profile(owner.id)).referralRewards.sharePoints,185);
  const rows=await store.db.prepare('SELECT rate_percent FROM referral_commissions WHERE friend_id=? ORDER BY created_at,source_event').all(friends[0].id);
  assert.deepEqual(rows.map(x=>x.rate_percent).sort((a,b)=>a-b),[5,10]);
});
test('failed referral bonus rolls back onboarding; retry qualifies exactly once without tasks',async t=>{
  const {store,user}=await fixture(t),owner=await user();
  const auth=await store.telegram({id:'900',firstName:'Friend',replayKey:'friend900',startParam:'ref_'+owner.code});
  const id=await store.authenticate(auth.token);
  await store.db.exec("CREATE TRIGGER reject_bonus BEFORE INSERT ON ledger WHEN NEW.type='referral' BEGIN SELECT RAISE(ABORT,'fixture failure'); END;");
  await assert.rejects(()=>complete(store,id),/fixture failure/);
  assert.equal((await store.profile(id)).onboarded,false);assert.equal((await store.profile(owner.id)).referrals,0);
  await store.db.exec('DROP TRIGGER reject_bonus');await complete(store,id);
  assert.equal((await store.profile(owner.id)).points,2700);
  await store.telegram({id:'900',firstName:'Friend',replayKey:'friend900again',startParam:''});
  assert.equal((await store.profile(owner.id)).points,2700);
  assert.deepEqual((await store.profile(id)).completedQuestIds,[]);
});
test('referral rewards count on points leaderboard; retired knowledge ranking is rejected',async t=>{
  const {store,user}=await fixture(t),owner=await user(),friend=await user(owner.code);
  for(let i=0;i<3;i++)await pass(store,(await user(owner.code)).id);
  await pass(store,friend.id);
  for(const u of [owner,friend]){const p=await store.profile(u.id);await store.updateSettings(u.id,{...p.settings,leaderboard:true,revision:p.settingsRevision});}
  assert.equal((await store.leaderboard(owner.id,'all','points')).you.rank,1);
  await assert.rejects(()=>store.leaderboard(owner.id,'all','knowledge'),{status:400});
  assert.equal((await store.leaderboard(owner.id,'week','points')).you.points,4300);
});
test('saved legacy policy upgrades tiers while preserving other reward settings',async t=>{
 const {store,user}=await fixture(t),owner=await user();
 const {defaultPolicy,rewardPolicy,validatePolicy}=await import('../src/reward-policy.js');
 const settings={...defaultPolicy(),daily:275};delete settings.referralTierVersion;
 settings.tiers=[{from:1,to:5,percent:1},{from:6,to:10,percent:2},{from:11,to:20,percent:5},{from:21,to:null,percent:10}];
 await store.db.prepare('INSERT INTO reward_policy(id,revision,settings,updated_at) VALUES(1,3,?,?)').run(JSON.stringify(settings),store.now());
 const updated=await rewardPolicy(store);assert.equal(updated.daily,275);assert.equal(updated.revision,3);assert.deepEqual(updated.tiers,[{from:1,to:5,percent:5},{from:6,to:10,percent:10},{from:11,to:null,percent:15}]);
 assert.equal(validatePolicy(updated).referralTierVersion,2);assert.equal((await store.profile(owner.id)).points,2500);
});
