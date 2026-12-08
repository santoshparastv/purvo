import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
import { validateTelegram } from '../src/auth.js';
import { answerKey, pass, signedData, token, complete } from './helpers.js';
const epoch = Date.parse('2026-11-17T12:00:00Z');
async function setup(t) {
  let now = epoch;
  const store = await Store.open(':memory:', () => now);
  t.after(async () => await store.close());
  const user = await store.sandbox(),
    uid = await store.authenticate(user.token);
  await complete(store, uid);
  return {
    store,
    uid,
    advance: ms => now += ms
  };
}
test('welcome and daily points are issued once, with a UTC reset', async t => {
  const {
    store,
    uid,
    advance
  } = await setup(t);
  assert.equal((await store.profile(uid)).points, 2500);
  assert.equal((await store.daily(uid)).awarded, true);
  assert.equal((await store.daily(uid)).awarded, false);
  assert.equal((await store.profile(uid)).points, 2600);
  advance(86400000);
  assert.equal((await store.daily(uid)).awarded, true);
  assert.equal((await store.profile(uid)).points, 2700);
  assert.equal((await store.history(uid)).filter(x => x.type === 'daily').length, 2);
});
test('ledger records reject update and delete', async t => {
  const {
    store
  } = await setup(t);
  await assert.rejects(async () => await store.db.exec('UPDATE ledger SET points=999999'), /immutable/);
  await assert.rejects(async () => await store.db.exec('DELETE FROM ledger'), /immutable/);
});
test('starting again resumes the same attempt without leaking answers', async t => {
  const {
    store,
    uid,
    advance
  } = await setup(t);
  const a = await store.start(uid);
  advance(1000);
  const b = await store.start(uid);
  assert.equal(a.id, b.id);
  assert.equal(a.deadline, b.deadline);
  assert.equal('correct' in b.question, false);
  assert.equal('questions' in b, false);
  assert.equal((await store.db.prepare('SELECT count(*) n FROM attempts').get()).n, 1);
});
test('quiz pass grants points once, duplicate answer retries are idempotent', async t => {
  const {
    store,
    uid
  } = await setup(t);
  const a = await store.start(uid),
    qs = await answerKey(store, a.id);
  let result;
  for (let i = 0; i < 4; i++) result = await store.answer(uid, {
    id: a.id,
    index: i,
    answer: qs[i].correct
  });
  assert.equal(result.passed, true);
  assert.equal(result.profile.points, 3000);
  assert.equal(result.profile.knowledge, 0);
  const retry = await store.answer(uid, {
    id: a.id,
    index: 3,
    answer: qs[3].correct
  });
  assert.equal(retry.profile.points, 3000);
  await assert.rejects(async () => await store.start(uid), {
    status: 409
  });
});
test('changing an already submitted answer and skipping questions are rejected', async t => {
  const {
    store,
    uid
  } = await setup(t);
  const a = await store.start(uid);
  await assert.rejects(async () => await store.answer(uid, {
    id: a.id,
    index: 1,
    answer: 0
  }), {
    status: 409
  });
  await store.answer(uid, {
    id: a.id,
    index: 0,
    answer: 0
  });
  await assert.rejects(async () => await store.answer(uid, {
    id: a.id,
    index: 0,
    answer: 1
  }), {
    status: 409
  });
});
test('late correct answers receive no credit', async t => {
  const {
    store,
    uid,
    advance
  } = await setup(t);
  const a = await store.start(uid),
    qs = await answerKey(store, a.id);
  let result;
  for (let i = 0; i < 4; i++) {
    advance(10001);
    result = await store.answer(uid, {
      id: a.id,
      index: i,
      answer: qs[i].correct
    });
  }
  assert.equal(result.correct, 0);
  assert.equal(result.passed, false);
  assert.equal(result.profile.points, 2500);
});
test('another account cannot answer or inspect a quiz', async t => {
  const {
    store,
    uid
  } = await setup(t);
  const a = await store.start(uid);
  const other = await store.authenticate((await store.sandbox()).token);
  await complete(store, other);
  await assert.rejects(async () => await store.answer(other, {
    id: a.id,
    index: 0,
    answer: 0
  }), {
    status: 404
  });
});
test('three failed attempts exhaust the daily allowance and reset the next UTC day', async t => {
  const {
    store,
    uid,
    advance
  } = await setup(t);
  for (let n = 0; n < 3; n++) {
    const a = await store.start(uid);
    for (let i = 0; i < 4; i++) await store.answer(uid, {
      id: a.id,
      index: i,
      answer: -1
    });
  }
  await assert.rejects(async () => await store.start(uid), {
    status: 429
  });
  advance(86400000);
  assert.ok((await store.start(uid)).id);
});
test('expired abandoned attempts do not award partial passing scores', async t => {
  const {
    store,
    uid,
    advance
  } = await setup(t);
  const a = await store.start(uid),
    qs = await answerKey(store, a.id);
  for (let i = 0; i < 3; i++) await store.answer(uid, {
    id: a.id,
    index: i,
    answer: qs[i].correct
  });
  advance(300001);
  await assert.rejects(async () => await store.answer(uid, {
    id: a.id,
    index: 3,
    answer: 0
  }), {
    status: 409
  });
  assert.notEqual((await store.start(uid)).id, a.id);
  const expired = await store.answer(uid, {
    id: a.id,
    index: 2,
    answer: qs[2].correct
  });
  assert.equal(expired.passed, false);
  assert.equal(expired.profile.points, 2500);
});
test('Telegram replay is rejected and repeat sign-in does not duplicate welcome points', async t => {
  const {
    store
  } = await setup(t);
  const id = validateTelegram(signedData({
    now: epoch
  }), token, epoch);
  const first = await store.telegram(id);
  await assert.rejects(async () => await store.telegram(id), {
    status: 409
  });
  const later = await store.telegram(validateTelegram(signedData({
    now: epoch + 1000
  }), token, epoch + 1000));
  assert.equal(later.profile.points, 2500);
  assert.equal(first.profile.referralCode, later.profile.referralCode);
});
test('a referral qualifies exactly once after a real Telegram invitee passes', async t => {
  const {
    store
  } = await setup(t);
  const a = await store.telegram(validateTelegram(signedData({
    now: epoch,
    id: 100
  }), token, epoch));
  const uidA = await store.authenticate(a.token);
  const b = await store.telegram(validateTelegram(signedData({
    now: epoch,
    id: 101,
    startParam: 'ref_' + a.profile.referralCode
  }), token, epoch));
  const uidB = await store.authenticate(b.token);
  assert.equal((await store.profile(uidA)).pendingReferrals, 1);
  assert.equal((await store.profile(uidA)).referrals, 0);
  const result = await pass(store, uidB);
  assert.equal(result.passed, true);
  assert.equal((await store.profile(uidA)).points, 2725);
  assert.equal((await store.profile(uidA)).pendingReferrals, 0);
  assert.equal((await store.profile(uidA)).referrals, 1);
  const qs = await answerKey(store, result.id);
  await store.answer(uidB, {
    id: result.id,
    index: 3,
    answer: qs[3].correct
  });
  assert.equal((await store.profile(uidA)).points, 2725);
});
test('existing accounts cannot reattribute themselves or earn self-referrals', async t => {
  const {
    store
  } = await setup(t);
  const first = await store.telegram(validateTelegram(signedData({
    now: epoch,
    id: 100
  }), token, epoch));
  const uid = await store.authenticate(first.token);
  await store.telegram(validateTelegram(signedData({
    now: epoch + 1000,
    id: 100,
    startParam: 'ref_' + first.profile.referralCode
  }), token, epoch + 1000));
  await pass(store, uid);
  assert.equal((await store.profile(uid)).referrals, 0);
  assert.equal((await store.profile(uid)).points, 3000);
});
test('sandbox referral codes cannot be used for real rewards', async t => {
  const {
    store,
    uid
  } = await setup(t);
  const ref = (await store.profile(uid)).referralCode;
  const real = await store.telegram(validateTelegram(signedData({
    now: epoch,
    startParam: 'ref_' + ref
  }), token, epoch));
  await pass(store, await store.authenticate(real.token));
  assert.equal((await store.profile(uid)).points, 2500);
});
test('data and sessions survive a database reopen; logout and expiry revoke access', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pruvo-store-'));
  t.after(() => rmSync(dir, {
    recursive: true,
    force: true
  }));
  const path = join(dir, 'test.sqlite');
  let now = epoch;
  let s = await Store.open(path, () => now);
  const account = await s.sandbox(),
    uid = await s.authenticate(account.token);
  await complete(s, uid);
  await s.daily(uid);
  await s.close();
  s = await Store.open(path, () => now);
  assert.equal(await s.authenticate(account.token), uid);
  assert.equal((await s.profile(uid)).points, 2600);
  await s.logout(account.token);
  assert.equal(await s.authenticate(account.token), null);
  const session = await s.issueSession(uid);
  now += 8 * 86400000;
  assert.equal(await s.authenticate(session), null);
  await s.close();
});
test('all six quizzes reward independently; repeat rewards and referral farming are blocked', async t => {
  const {
    store,
    uid
  } = await setup(t);
  const ids = ['ton-basics-v1', 'wallet-safety-v1', 'scam-signals-v1', 'ton-connect-v1', 'community-v1', 'pruvo-points-v1'];
  for (const id of ids) {
    const a = await store.start(uid, id),
      qs = await answerKey(store, a.id);
    let result;
    for (let i = 0; i < 4; i++) result = await store.answer(uid, {
      id: a.id,
      index: i,
      answer: qs[i].correct
    });
    assert.equal(result.passed, true);
    await assert.rejects(async () => await store.start(uid, id), {
      status: 409
    });
  }
  const p = await store.profile(uid);
  assert.equal(p.completedQuestIds.length, 6);
  assert.equal(p.points, 4800);
  assert.equal(p.knowledge, 0);
  await assert.rejects(async () => await store.start(uid, 'invented'), {
    status: 404
  });
});
test('quiz attempt caps and resume states are independent per quest', async t => {
  const {
    store,
    uid
  } = await setup(t);
  const other = await store.start(uid, 'wallet-safety-v1');
  for (let n = 0; n < 3; n++) {
    const a = await store.start(uid);
    for (let i = 0; i < 4; i++) await store.answer(uid, {
      id: a.id,
      index: i,
      answer: -1
    });
  }
  await assert.rejects(async () => await store.start(uid), {
    status: 429
  });
  assert.equal((await store.start(uid, 'wallet-safety-v1')).id, other.id);
});
test('spin retries return the saved result and reset only at the UTC boundary', async t => {
  const {
    store,
    uid,
    advance
  } = await setup(t);
  const first = await store.spin(uid);
  assert.equal(first.awarded, true);
  assert.ok([250, 500, 1000, 2500, 5000].includes(first.reward));
  for (let i = 0; i < 20; i++) {
    const repeat = await store.spin(uid);
    assert.equal(repeat.awarded, false);
    assert.equal(repeat.reward, first.reward);
  }
  assert.equal((await store.profile(uid)).points, 2500 + first.reward);
  assert.equal((await store.profile(uid)).knowledge, 0);
  advance(12 * 3600000 - 1);
  assert.equal((await store.spin(uid)).awarded, false);
  advance(1);
  assert.equal((await store.spin(uid)).awarded, true);
});
test('profile validation, stale saves and settings cannot modify rewards or another account', async t => {
  const {
      store,
      uid
    } = await setup(t),
    other = await store.authenticate((await store.sandbox()).token);
  const data = {
    displayName: 'संतोष',
    bio: 'Curious learner',
    avatar: 'spark',
    revision: (await store.profile(uid)).profileRevision
  };
  assert.equal((await store.updateProfile(uid, data)).profile.displayName, 'Member');
  await assert.rejects(async () => await store.updateProfile(uid, data), {
    status: 409
  });
  for (const change of [{
    displayName: ' '
  }, {
    displayName: 'x'.repeat(33)
  }, {
    bio: 'x'.repeat(161)
  }, {
    avatar: '<script>'
  }, {
    displayName: 'bad\nname'
  }, {
    user_id: other
  }, {
    points: 100000
  }]) await assert.rejects(async () => await store.updateProfile(uid, {
    ...data,
    revision: 1,
    ...change
  }), {
    status: 400
  });
  const settings = {
    theme: 'light',
    reduceMotion: true,
    hideBalance: true,
    timeZone: 'utc',
    leaderboard: true,
    revision: 0
  };
  const p = (await store.updateSettings(uid, settings)).profile;
  assert.equal(p.settings.theme, 'light');
  assert.equal(p.points, 2500);
  await assert.rejects(async () => await store.updateSettings(uid, settings), {
    status: 409
  });
  await assert.rejects(async () => await store.updateSettings(uid, {
    ...settings,
    revision: 1,
    hideBalance: 'true'
  }), {
    status: 400
  });
  assert.equal((await store.profile(other)).displayName, 'Member');
  assert.equal((await store.profile(other)).settings.leaderboard, true);
});
test('version 1 migration preserves progress; preferences survive a reopen', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pruvo-migrate-'));
  t.after(() => rmSync(dir, {
    recursive: true,
    force: true
  }));
  const path = join(dir, 'test.sqlite');
  let s = await Store.open(path, () => epoch);
  const account = await s.sandbox(),
    uid = await s.authenticate(account.token);
  await complete(s, uid);
  await s.daily(uid);
  await pass(s, uid);
  await s.db.exec('DROP TABLE preferences; DROP TABLE accounts; PRAGMA user_version=1;');
  await s.close();
  s = await Store.open(path, () => epoch);
  assert.equal((await s.db.prepare('PRAGMA user_version').get()).user_version, 16);
  assert.equal((await s.profile(uid)).points, 3100);
  assert.equal((await s.profile(uid)).passed, true);
  await s.updateProfile(uid, {
    displayName: 'Saved learner',
    bio: 'Still here',
    avatar: 'heart',
    revision: 0
  });
  await s.updateSettings(uid, {
    theme: 'system',
    reduceMotion: true,
    hideBalance: true,
    timeZone: 'utc',
    leaderboard: false,
    revision: 0
  });
  await s.close();
  s = await Store.open(path, () => epoch);
  assert.equal(await s.authenticate(account.token), uid);
  assert.equal((await s.profile(uid)).displayName, 'Member');
  assert.equal((await s.preferences(uid)).display_name,'Saved learner');
  assert.equal((await s.profile(uid)).settings.hideBalance, true);
  await s.close();
});
test('session revocation retains this session and never revokes another user', async t => {
  const {
    store,
    uid
  } = await setup(t);
  const current = await store.issueSession(uid),
    second = await store.issueSession(uid),
    other = await store.sandbox();
  assert.equal((await store.account(uid, current)).sessions.length, 3);
  assert.equal((await store.revokeOthers(uid, current)).removed, 2);
  assert.equal(await store.authenticate(current), uid);
  assert.equal(await store.authenticate(second), null);
  assert.ok(await store.authenticate(other.token));
  assert.equal((await store.account(uid, current)).sessions[0].current, true);
});
test('exports are account scoped and exclude answer keys, secrets and other accounts', async t => {
  const {
    store,
    uid
  } = await setup(t);
  await store.start(uid);
  const other = await store.sandbox();
  const data = await store.exportAccount(uid),
    raw = JSON.stringify(data);
  assert.equal(data.profile.userId, (await store.profile(uid)).userId);
  assert.equal(data.rewards.length, 1);
  assert.equal(data.quizzes.length, 1);
  for (const secret of ['questions', 'correct', 'telegram_id', 'hash', other.token, other.profile.userId]) assert.equal(raw.includes(secret), false, secret);
});
test('leaderboard visibility, tied ranks, weekly reset and sandbox isolation are enforced', async t => {
  const {
      store,
      uid,
      advance
    } = await setup(t),
    other = await store.authenticate((await store.sandbox()).token);
  const opt = async id => {
    await complete(store, id);
    return await store.updateSettings(id, {
      theme: 'dark',
      reduceMotion: false,
      hideBalance: false,
      timeZone: 'local',
      leaderboard: true,
      revision: 0
    });
  };
  assert.equal((await store.leaderboard(uid)).entries.length, 1);
  await opt(uid);
  await opt(other);
  await store.daily(uid);
  await store.daily(other);
  let board = await store.leaderboard(uid);
  assert.equal(board.entries.length, 2);
  assert.ok(board.entries.every(r => r.rank === 1 && r.points === 2600));
  assert.equal(board.you.rank, 1);
  await pass(store, uid);
  assert.equal((await store.leaderboard(other)).you.rank, 2);
  const real = await store.telegram(validateTelegram(signedData({
    now: epoch,
    id: 123
  }), token, epoch));
  await opt(await store.authenticate(real.token));
  assert.equal((await store.leaderboard(uid)).total, 2);
  assert.equal((await store.leaderboard(await store.authenticate(real.token))).total, 1);
  advance(7 * 86400000);
  board = await store.leaderboard(uid, 'week');
  assert.ok(board.entries.every(r => r.knowledge === undefined && r.points === 0));
  assert.equal((await store.leaderboard(uid)).you.knowledge, undefined);
  await store.updateSettings(uid, {
    theme: 'dark',
    reduceMotion: false,
    hideBalance: false,
    timeZone: 'local',
    leaderboard: false,
    revision: 1
  });
  assert.equal((await store.leaderboard(uid)).you, null);
  assert.equal(JSON.stringify(board).includes(uid), false);
});
test('passing different quests rewards an inviter only once', async t => {
  const {
    store
  } = await setup(t);
  const a = await store.telegram(validateTelegram(signedData({
    now: epoch,
    id: 200
  }), token, epoch));
  const b = await store.telegram(validateTelegram(signedData({
    now: epoch,
    id: 201,
    startParam: 'ref_' + a.profile.referralCode
  }), token, epoch));
  await complete(store, await store.authenticate(b.token));
  for (const id of ['wallet-safety-v1', 'ton-basics-v1']) {
    const q = await store.start(await store.authenticate(b.token), id),
      key = await answerKey(store, q.id);
    for (let i = 0; i < 4; i++) await store.answer(await store.authenticate(b.token), {
      id: q.id,
      index: i,
      answer: key[i].correct
    });
  }
  assert.equal((await store.profile(await store.authenticate(a.token))).referrals, 1);
  assert.equal((await store.profile(await store.authenticate(a.token))).points, 2745);
});


test('leaderboard defaults on, migrates untouched preferences and preserves saved opt-outs', async t => {
  const {store, uid} = await setup(t);
  const other = await store.authenticate((await store.sandbox()).token);
  assert.equal((await store.profile(uid)).settings.leaderboard, true);
  await complete(store, uid);
  await complete(store, other);
  assert.equal((await store.leaderboard(uid)).total, 2);
  assert.equal((await store.leaderboard(uid)).entries[0].avatar, 'initials');
  await store.db.exec('UPDATE preferences SET leaderboard=0');
  await store.updateSettings(other, {theme:'dark', reduceMotion:false, hideBalance:false, timeZone:'local', leaderboard:false, revision:0});
  await store.db.exec('PRAGMA user_version=15');
  await store.initialize();
  assert.equal((await store.profile(uid)).settings.leaderboard, true);
  assert.equal((await store.profile(other)).settings.leaderboard, false);
  await store.updateSettings(uid, {theme:'dark', reduceMotion:false, hideBalance:false, timeZone:'local', leaderboard:false, revision:0});
  await store.initialize();
  assert.equal((await store.leaderboard(uid)).total, 0);
});


test('leaderboard hides generated usernames and private names consistently', async t => {
 const {store,uid}=await setup(t);
 await store.db.prepare('UPDATE accounts SET username=?,full_name=? WHERE user_id=?').run('user_abcdef1234567890','Anika Shah',uid);
 await store.db.prepare('UPDATE preferences SET display_name=? WHERE user_id=?').run('user_abcdef1234567890',uid);
 let board=await store.leaderboard(uid);
 assert.equal(board.you.name,'Member');assert.equal(board.you.position,1);
 await store.db.prepare('UPDATE preferences SET display_name=? WHERE user_id=?').run('Anika',uid);
 board=await store.leaderboard(uid);assert.equal(board.you.name,'Member');
 assert.equal('email' in board.you,false);
});

test('legacy Knowledge scores cannot break equal tPRU ranks', async t => {
  const {store,uid}=await setup(t);
  const second=await store.sandbox(), other=await store.authenticate(second.token);
  await complete(store,other);
  await store.grant(uid,'legacy-score-a','daily',100,900);
  await store.grant(other,'legacy-score-b','daily',100,0);
  const board=await store.leaderboard(uid);
  assert.equal(board.mode,'points');
  assert.equal(board.entries.length,2);
  assert.ok(board.entries.every(r=>r.rank===1 && r.points===2600));
  assert.ok(board.entries.every(r=>!('knowledge' in r)));
});

test('daily reward resets at midnight UTC, not 24 hours after claiming',async t=>{
  const {store,uid,advance}=await setup(t);
  advance(11*3600000); // 23:00 UTC
  const first=await store.daily(uid);
  assert.equal(first.profile.nextDailyAt,Date.parse('2026-11-18T00:00:00Z'));
  advance(3600000-1);
  assert.equal((await store.daily(uid)).awarded,false);
  advance(1); // midnight
  const results=await Promise.all([store.daily(uid),store.daily(uid)]);
  assert.equal(results.filter(r=>r.awarded).length,1);
  assert.equal(results[0].profile.streak.days,2);
  advance(12*3600000); // noon does not reset
  assert.equal((await store.daily(uid)).awarded,false);
});

test('Telegram display name overrides custom handles and welcome points immediately rank',async t=>{
 const {store}=await setup(t);
 const login=await store.telegram(validateTelegram(signedData({now:epoch,id:89101,name:'Anika',lastName:'Shah'}),token,epoch));
 const uid=await store.authenticate(login.token);
 await complete(store,uid,{username:'different_handle',fullName:'Private Legal Name'});
 const profile=await store.profile(uid),board=await store.leaderboard(uid);
 assert.equal(profile.displayName,'Anika Shah');
 assert.equal(board.you.name,'Anika Shah');
 assert.equal(board.you.points,2500);
 assert.equal(JSON.stringify(board).includes('Private Legal Name'),false);
});
