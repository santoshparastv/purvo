import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beginCell, Cell, contractAddress, storeStateInit } from '@ton/core';
import { Store } from '../src/store.js';
import { WalletService, proofDigest, verifyWalletProof } from '../src/wallet.js';
import { complete } from './helpers.js';
const epoch = Date.parse('2026-11-17T12:00:00Z');
const contracts = JSON.parse(readFileSync(new URL('../src/wallet-contracts.json', import.meta.url))).wallets;
async function setup(t, options = {}) {
  let now = epoch;
  const store = await Store.open(':memory:', () => now);
  t.after(async () => await store.close());
  const auth = await store.sandbox(),
    uid = await store.authenticate(auth.token);
  const wallet = await WalletService.open(store, options);
  return {
    store,
    uid,
    token: auth.token,
    wallet,
    advance: ms => now += ms
  };
}
function fixture(payload = randomBytes(32).toString('base64url'), contract = contracts.find(c => c.layout === 'v3v4')) {
  const keys = generateKeyPairSync('ed25519'),
    key = keys.publicKey.export({
      type: 'spki',
      format: 'der'
    }).subarray(-32);
  const builder = beginCell();
  if (contract.layout === 'v5') builder.storeBit(true);
  builder.storeUint(0, 32);
  if (contract.layout !== 'v1v2') builder.storeUint(698983191, 32);
  builder.storeBuffer(key).storeBit(false);
  const state = {
      code: Cell.fromBase64(contract.codeBoc),
      data: builder.endCell()
    },
    address = contractAddress(0, state).toRawString();
  const data = {
    address,
    chain: '-239',
    publicKey: key.toString('hex'),
    walletStateInit: beginCell().store(storeStateInit(state)).endCell().toBoc().toString('base64'),
    proof: {
      domain: {
        value: 'app.test',
        lengthBytes: 8
      },
      timestamp: epoch / 1000,
      payload
    }
  };
  const resign = () => {
    data.proof.signature = sign(null, proofDigest(data.address, data.proof), keys.privateKey).toString('base64');
    return data;
  };
  return {
    data: resign(),
    resign
  };
}
test('onboarding gates every reward action and gives an immutable public identity', async t => {
  const {
      store,
      uid
    } = await setup(t),
    before = await store.profile(uid);
  assert.match(before.userId, /^PRV-[A-F0-9]{16}$/);
  assert.equal(before.onboarded, false);
  assert.equal('accountId' in before, false);
  for (const action of [async () => await store.daily(uid), async () => await store.spin(uid), async () => await store.start(uid), async () => await store.answer(uid, {})]) await assert.rejects(action, {
    status: 403
  });
  const after = await complete(store, uid);
  assert.equal(after.userId, before.userId);
  assert.equal(after.onboarded, true);
  assert.equal(after.emailVerified, false);
  assert.equal(after.points, before.points);
  assert.equal((await store.daily(uid)).awarded, true);
});
test('identity validation, unique normalized usernames and revisions prevent incomplete or stale profiles', async t => {
  const {
    store,
    uid
  } = await setup(t);
  const details = {
    fullName: 'Example Learner',
    username: 'Learner_One',
    email: 'LEARNER@example.invalid',
    twitter: '@learner',
    discord: 'learner.one',
    privacyAcknowledged: true,
    revision: 0
  };
  for (const change of [{
    fullName: 'x'.repeat(101)
  }, {
    username: 'admin'
  }, {
    email: 'invalid'
  }, {
    twitter: ''
  }, {
    discord: 'a..b'
  }, {
    privacyAcknowledged: false
  }, {
    kyc: true
  }, {
    userId: 'PRV-other'
  }]) await assert.rejects(async () => await store.saveIdentity(uid, {
    ...details,
    ...change
  }), {
    status: 400
  });
  assert.equal((await store.profile(uid)).onboarded, false);
  const saved = (await store.saveIdentity(uid, details)).profile;
  assert.equal(saved.username, 'learner_one');
  assert.equal(saved.email, 'learner@example.invalid');
  assert.equal(saved.twitter, 'learner');
  await assert.rejects(async () => await store.saveIdentity(uid, details), {
    status: 409
  });
  const other = await store.authenticate((await store.sandbox()).token);
  await assert.rejects(async () => await store.saveIdentity(other, {
    ...details,
    username: 'LEARNER_ONE'
  }), {
    status: 409
  });
  assert.equal((await store.profile(other)).onboarded, false);
  await store.saveIdentity(uid, {
    ...details,
    username: 'learner_new',
    revision: 1
  });
  assert.equal((await store.profile(uid)).userId, saved.userId);
});
test('leaderboard shows account name but never contact details', async t => {
  const {
    store,
    uid
  } = await setup(t);
  await complete(store, uid, {
    username: 'public_learner',
    fullName: 'Private Legal Name',
    email: 'private@example.invalid',
    twitter: 'private_x',
    discord: 'private.discord'
  });
  await store.updateSettings(uid, {
    ...(await store.profile(uid)).settings,
    leaderboard: true,
    revision: 0
  });
  const serialized = JSON.stringify(await store.leaderboard(uid));
  assert.match(serialized, /Member/);
  for (const secret of ['private@example.invalid', 'private_x', 'private.discord']) assert.equal(serialized.includes(secret), false);
});
test('known TON wallet code versions verify ownership from StateInit and Ed25519', () => {
  for (const contract of contracts) {
    const {
      data
    } = fixture(undefined, contract);
    const verified = verifyWalletProof(data, {
      domain: 'app.test',
      network: '-239',
      now: epoch
    });
    assert.equal(verified.address, data.address);
    assert.equal(verified.version, contract.name);
  }
});
test('TON proof rejects altered signatures, domains, timestamps, networks, addresses and keys', () => {
  const original = fixture().data;
  for (const modify of [d => d.chain = '-3', d => d.address = '0:' + randomBytes(32).toString('hex'), d => d.publicKey = '00'.repeat(32), d => d.walletStateInit = 'bogus', d => d.proof.domain.value = 'evil.test', d => d.proof.domain.lengthBytes = 1, d => d.proof.timestamp -= 301, d => d.proof.timestamp += 31, d => d.proof.signature = Buffer.alloc(64).toString('base64'), d => d.proof.payload = 'bad']) {
    const data = structuredClone(original);
    modify(data);
    assert.throws(() => verifyWalletProof(data, {
      domain: 'app.test',
      network: '-239',
      now: epoch
    }), {
      status: 400
    });
  }
});
test('wallet challenges are session bound, single use, expiring and replace previous requests', async t => {
  const {
    store,
    uid,
    token,
    wallet,
    advance
  } = await setup(t);
  await assert.rejects(async () => await wallet.challenge(uid, token), {
    status: 403
  });
  await complete(store, uid);
  const old = await wallet.challenge(uid, token),
    fresh = await wallet.challenge(uid, token),
    f = fixture(fresh.payload);
  await assert.rejects(async () => await wallet.link(uid, token, fixture(old.payload).data, 'app.test'), {
    status: 409
  });
  await assert.rejects(async () => await wallet.link(uid, await store.issueSession(uid), f.data, 'app.test'), {
    status: 409
  });
  assert.equal((await wallet.link(uid, token, f.data, 'app.test')).connected, true);
  await assert.rejects(async () => await wallet.link(uid, token, f.data, 'app.test'), {
    status: 409
  });
  await wallet.disconnect(uid);
  assert.equal((await wallet.status(uid)).connected, false);
  const expired = await wallet.challenge(uid, token);
  advance(300001);
  await assert.rejects(async () => await wallet.link(uid, token, fixture(expired.payload).data, 'app.test'), {
    status: 409
  });
});
test('wallet ownership cannot be shared across accounts and failed proof cannot link', async t => {
  const {
    store,
    uid,
    token,
    wallet
  } = await setup(t);
  await complete(store, uid);
  const f = fixture((await wallet.challenge(uid, token)).payload);
  const bad = structuredClone(f.data);
  bad.proof.signature = Buffer.alloc(64).toString('base64');
  await assert.rejects(async () => await wallet.link(uid, token, bad, 'app.test'), {
    status: 400
  });
  assert.equal((await wallet.status(uid)).connected, false);
  await wallet.link(uid, token, f.data, 'app.test');
  const other = await store.sandbox(),
    otherId = await store.authenticate(other.token);
  await complete(store, otherId);
  f.data.proof.payload = (await wallet.challenge(otherId, other.token)).payload;
  f.resign();
  await assert.rejects(async () => await wallet.link(otherId, other.token, f.data, 'app.test'), {
    status: 409
  });
  assert.equal((await wallet.status(otherId)).connected, false);
  await wallet.disconnect(uid);
  assert.equal((await wallet.link(otherId, other.token, f.data, 'app.test')).connected, true);
});
test('RPC wallet balances preserve nano precision, report activity and cache reads', async t => {
  let calls = 0;
  const {
    store,
    uid,
    token,
    wallet,
    advance
  } = await setup(t, {
    fetcher: async (url, options) => {
      calls++;
      const request = JSON.parse(options.body);
      assert.equal(options.redirect, 'error');
      return Response.json({
        result: request.method === 'getAddressInformation' ? {
          balance: '1234567890123456789',
          state: 'active'
        } : [{
          transaction_id: {
            hash: 'transaction-hash'
          },
          utime: epoch / 1000,
          in_msg: {
            value: '1000000001'
          },
          out_msgs: [],
          fee: '1000000'
        }]
      });
    }
  });
  await complete(store, uid);
  await wallet.link(uid, token, fixture((await wallet.challenge(uid, token)).payload).data, 'app.test');
  const activity = await wallet.activity(uid);
  assert.equal(activity.balance, '1234567890.123456789');
  assert.equal(activity.transactions[0].amount, '1.000000001');
  assert.equal(activity.transactions[0].direction, 'received');
  assert.equal(activity.transactions[0].fee, '0.001');
  await wallet.activity(uid);
  assert.equal(calls, 2);
  advance(15001);
  await wallet.activity(uid);
  assert.equal(calls, 4);
  await wallet.disconnect(uid);
  await assert.rejects(wallet.activity(uid), {
    status: 409
  });
});
test('RPC errors and oversized responses do not become a false zero balance', async t => {
  const {
    store,
    uid,
    token,
    wallet
  } = await setup(t, {
    fetcher: async () => Response.json({
      error: {
        message: 'private provider detail'
      }
    })
  });
  await complete(store, uid);
  await wallet.link(uid, token, fixture((await wallet.challenge(uid, token)).payload).data, 'app.test');
  await assert.rejects(wallet.activity(uid), {
    status: 503
  });
  wallet.fetcher = async () => new Response('x'.repeat(512001));
  await assert.rejects(wallet.activity(uid), {
    status: 503
  });
  await assert.rejects(async () => await WalletService.open(store, {
    rpcUrl: 'http://unsafe.test'
  }), /HTTPS/);
});

test('wallet balance remains available when transaction history is rate-limited',async t=>{
  let calls=0;
  const {store,uid,token,wallet}=await setup(t,{fetcher:async(url,options)=>{
    calls++;return JSON.parse(options.body).method==='getAddressInformation'?Response.json({result:{balance:'4200000001',state:'active'}}):Response.json({error:{message:'Rate limited'}},{status:429});
  }});
  await complete(store,uid);await wallet.link(uid,token,fixture((await wallet.challenge(uid,token)).payload).data,'app.test');
  const balances=await Promise.all([wallet.balance(uid),wallet.balance(uid)]);
  assert.equal(calls,1);assert.equal(balances[0].balance,'4.200000001');
  const activity=await wallet.activity(uid);assert.equal(activity.balance,'4.200000001');
  assert.equal(activity.transactions,null);assert.match(activity.activityError,/temporarily unavailable/);assert.equal(calls,2);
});

test('a rejected optional TON API key falls back to public reads without leaking the key',async t=>{
  const headers=[];const {store,uid,token,wallet}=await setup(t,{apiKey:'fixture-rejected-key',fetcher:async(url,options)=>{
    headers.push(options.headers);return options.headers['X-API-Key']?Response.json({error:'Unauthorized'},{status:401}):Response.json({result:{balance:'1200000000',state:'uninitialized'}});
  }});
  await complete(store,uid);await wallet.link(uid,token,fixture((await wallet.challenge(uid,token)).payload).data,'app.test');
  const result=await wallet.balance(uid);assert.equal(result.balance,'1.2');assert.equal(headers.length,2);
  assert.equal(headers[1]['X-API-Key'],undefined);assert.ok(!JSON.stringify(result).includes('fixture-rejected-key'));
});

test('TON proof accepts standard and URL-safe signatures with optional padding',()=>{
  const original=fixture().data;
  for(const encoding of ['base64','base64url'])for(const padded of [true,false]){
    const data=structuredClone(original);
    data.proof.signature=Buffer.from(original.proof.signature,'base64').toString(encoding).replace(/=+$/,'')+(padded?'==':'');
    assert.equal(verifyWalletProof(data,{domain:'app.test',network:'-239',now:epoch}).address,data.address);
  }
  const data=structuredClone(original);data.proof.signature='!'+data.proof.signature.slice(1);
  assert.throws(()=>verifyWalletProof(data,{domain:'app.test',network:'-239',now:epoch}),{status:400});
});

test('blank onboarding username uses verified Telegram handle once; later sign-ins preserve identity',async t=>{
 const store=await Store.open(':memory:');t.after(()=>store.close());
 const first=await store.telegram({id:'92001',firstName:'Telegram Member',username:'real_telegram_handle',replayKey:'first-signin',startParam:''});const uid=await store.authenticate(first.token);
 assert.equal(first.profile.telegramUsername,'real_telegram_handle');assert.equal(first.profile.username,null);
 const saved=(await store.saveIdentity(uid,{username:'',fullName:'Telegram Member',email:'member@example.com',twitter:'member_x',privacyAcknowledged:true,revision:0})).profile;
 assert.equal(saved.username,'real_telegram_handle');assert.equal(saved.displayName,'Telegram Member');
 const later=await store.telegram({id:'92001',firstName:'New name',username:'renamed_telegram',replayKey:'second-signin',startParam:''});assert.equal(later.profile.username,'real_telegram_handle');assert.equal(later.profile.displayName,'New name');
 const edited=(await store.saveIdentity(uid,{fullName:'Updated Member',email:'member@example.com',twitter:'member_x',privacyAcknowledged:true,revision:1})).profile;assert.equal(edited.username,'real_telegram_handle');
 const second=await store.telegram({id:'92002',firstName:'Other Member',username:'real_telegram_handle',replayKey:'third-signin',startParam:''});const other=await store.authenticate(second.token);
 await assert.rejects(store.saveIdentity(other,{username:'',fullName:'Other Member',email:'other@example.com',twitter:'other_x',privacyAcknowledged:true,revision:0}),{status:409});
});

test('full name is optional while email and Twitter remain required', async t => {
  const {store,uid}=await setup(t);
  const details={username:'optional_name',email:'person@example.com',twitter:'person',privacyAcknowledged:true,revision:0};
  for (const change of [{email:''},{twitter:''}]) await assert.rejects(store.saveIdentity(uid,{...details,...change}),{status:400});
  const {profile}=await store.saveIdentity(uid,details);
  assert.equal(profile.fullName,'');
  assert.equal(profile.onboarded,true);
});

test('testnet wallet proof links only on testnet and reports its correct explorer',async t=>{
 const {store,uid,token,wallet}=await setup(t,{network:'testnet'});await complete(store,uid);
 const challenge=await wallet.challenge(uid,token),f=fixture(challenge.payload);f.data.chain='-3';f.resign();
 assert.throws(()=>verifyWalletProof(f.data,{domain:'app.test',network:'-239',now:epoch}),{status:400});
 const linked=await wallet.link(uid,token,f.data,'app.test');assert.equal(linked.network,'testnet');assert.equal(linked.networkMatches,true);assert.match(linked.explorerUrl,/testnet.tonviewer/);
});

 test('undeployed wallets show incoming TON transfers in recent activity',async t=>{
 const {store,uid,token,wallet}=await setup(t,{fetcher:async(url,options)=>{
 const req=JSON.parse(options.body);
 if(req.method==='getAddressInformation')return Response.json({result:{balance:'1000000000',state:'uninitialized'}});
 assert.equal(req.params.archival,true);
 return Response.json({result:[{transaction_id:{hash:'receipt'},utime:epoch/1000,in_msg:{value:'1000000000'},out_msgs:[],fee:'0'}]});
 }});
 await complete(store,uid);await wallet.link(uid,token,fixture((await wallet.challenge(uid,token)).payload).data,'app.test');
 const result=await wallet.activity(uid);
 assert.equal(result.accountState,'uninitialized');assert.equal(result.transactions.length,1);
 assert.equal(result.transactions[0].direction,'received');assert.equal(result.transactions[0].amount,'1');
 });
