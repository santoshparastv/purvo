import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { get as httpGet, request as httpRequest } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/server.js';
import { signedData, token, answerKey, complete } from './helpers.js';
async function app(t, options = {}) {
  const {
    server,
    store
  } = await createApp(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await store.close();
  });
  const request = (path, {
    data,
    cookie = '',
    headers = {},
    method = data === undefined ? 'GET' : 'POST',
    raw
  } = {}) => fetch(origin + path, {
    method,
    headers: {
      ...(data === undefined ? {} : {
        'Content-Type': 'application/json',
        Origin: origin
      }),
      ...(cookie ? {
        Cookie: cookie
      } : {}),
      ...headers
    },
    body: raw ?? (data === undefined ? undefined : JSON.stringify(data))
  });
  async function login() {
    const r = await request('/api/auth/sandbox', {
      data: {}
    });
    assert.equal(r.status, 200);
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const body = await r.json();
    body.profile = await complete(store, await store.authenticate(cookie.split('=')[1]));
    return {
      cookie,
      body,
      headers: r.headers
    };
  }
  return {
    request,
    login,
    store,
    origin
  };
}
test('local alpha serves assets and restricts secrets and source code', async t => {
  const a = await app(t);
  for (const path of ['/', '/app.js', '/styles.css', '/favicon.svg', '/wallet.js', '/wallet-icon.png', '/privacy', '/tonconnect-manifest.json', '/vendor/tonconnect-ui.min.js']) assert.equal((await a.request(path)).status, 200, path);
  for (const path of ['/.env', '/src/content.js', '/data/pruvo-local.sqlite', '/package.json', '/documents/litepaper.pdf', '/documents/security.pdf', '/docs/DEVELOPMENT-STATUS.md', '/src/wallet-contracts.json']) assert.equal((await a.request(path)).status, 404, path);
  const cfg = await (await a.request('/api/config')).json();
  assert.equal(cfg.sandbox, true);
  assert.equal(cfg.wallet.enabled, false);
  assert.equal('questions' in cfg.quest, false);
});
test('authentication is required; session cookie is HttpOnly; existing sandbox session is reused', async t => {
  const a = await app(t);
  assert.equal((await a.request('/api/me')).status, 401);
  const user = await a.login();
  assert.match(user.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const repeat = await (await a.request('/api/auth/sandbox', {
    data: {},
    cookie: user.cookie
  })).json();
  assert.equal(repeat.profile.referralCode, user.body.profile.referralCode);
  assert.equal((await a.store.db.prepare('SELECT COUNT(*) n FROM users').get()).n, 1);
});
test('forged origin and host headers are rejected', async t => {
  const a = await app(t);
  assert.equal((await a.request('/api/auth/sandbox', {
    data: {},
    headers: {
      Origin: 'https://attacker.test'
    }
  })).status, 403);
  const status = await new Promise((resolve, reject) => {
    const req = httpGet(a.origin + '/api/config', {
      headers: {
        Host: 'attacker.test'
      }
    }, res => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
  });
  assert.equal(status, 403);
  assert.equal((await a.request('/api/config', {
    headers: {
      'Sec-Fetch-Site': 'cross-site'
    }
  })).status, 403);
});
test('bad JSON, non-object JSON, wrong content type and oversized bodies fail', async t => {
  const a = await app(t);
  for (const raw of ['{bad', '[]', 'null']) assert.equal((await a.request('/api/auth/sandbox', {
    data: {},
    raw
  })).status, 400);
  assert.equal((await a.request('/api/auth/sandbox', {
    data: {},
    headers: {
      'Content-Type': 'text/plain'
    }
  })).status, 415);
  assert.equal((await a.request('/api/auth/sandbox', {
    data: {
      padding: 'x'.repeat(20000)
    }
  })).status, 413);
});
test('concurrent daily claims award once and ignore supplied point balances', async t => {
  const a = await app(t),
    {
      cookie
    } = await a.login();
  const responses = await Promise.all(Array.from({
    length: 10
  }, () => a.request('/api/daily', {
    data: {
      points: 999999,
      user_id: 'other'
    },
    cookie
  }).then(r => r.json())));
  assert.equal(responses.filter(x => x.awarded).length, 1);
  assert.equal((await (await a.request('/api/me', {
    cookie
  })).json()).profile.points, 2600);
});
test('quiz ownership and repeated submissions are enforced through HTTP', async t => {
  const a = await app(t),
    u = await a.login(),
    v = await a.login();
  const start = await (await a.request('/api/quiz/start', {
    data: {},
    cookie: u.cookie
  })).json();
  const qs = await answerKey(a.store, start.id);
  assert.equal((await a.request('/api/quiz/answer', {
    cookie: v.cookie,
    data: {
      id: start.id,
      index: 0,
      answer: 0
    }
  })).status, 404);
  let final;
  for (let i = 0; i < 4; i++) final = await (await a.request('/api/quiz/answer', {
    cookie: u.cookie,
    data: {
      id: start.id,
      index: i,
      answer: qs[i].correct
    }
  })).json();
  assert.equal(final.profile.points, 3000);
  const replay = await (await a.request('/api/quiz/answer', {
    cookie: u.cookie,
    data: {
      id: start.id,
      index: 3,
      answer: qs[3].correct
    }
  })).json();
  assert.equal(replay.profile.points, 3000);
});
test('Telegram mode disables sandbox login, enforces invitation and validates signed data', async t => {
  const now = Date.now(),
    a = await app(t, {
      botToken: token,
      botUsername: 'pruvo_test_bot',
      allowlist: ['42'],
      now: () => now
    });
  assert.equal((await a.request('/api/auth/sandbox', {
    data: {}
  })).status, 404);
  assert.equal((await a.request('/api/auth/telegram', {
    data: {
      initData: signedData({
        now,
        id: 43
      })
    }
  })).status, 403);
  const payload = {
    initData: signedData({
      now,
      id: 42
    })
  };
  const r = await a.request('/api/auth/telegram', {
    data: payload
  });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).profile.kind, 'telegram');
  assert.equal((await a.request('/api/auth/telegram', {
    data: payload
  })).status, 409);
});
test('logout revokes a session and malformed cookies do not authenticate', async t => {
  const a = await app(t),
    {
      cookie
    } = await a.login();
  assert.equal((await a.request('/api/logout', {
    cookie,
    data: {}
  })).status, 200);
  assert.equal((await a.request('/api/me', {
    cookie
  })).status, 401);
  assert.equal((await a.request('/api/me', {
    cookie: 'pruvo_session=bogus'
  })).status, 401);
});
test('production configuration fails closed without Telegram, HTTPS and invitation IDs', async () => {
  await assert.rejects(async () => await createApp({
    production: true
  }), /Production requires/);
  await assert.rejects(async () => await createApp({
    production: true,
    botToken: token,
    origin: 'http://localhost:3000',
    allowlist: ['42']
  }), /HTTPS/);
  await assert.rejects(async () => await createApp({
    production: true,
    botToken: token,
    origin: 'https://example.test',
    allowlist: ['42'],
    sandbox: true
  }), /isolated/);
});
test('all account and community endpoints require authentication and do not expose quiz answers', async t => {
  const a = await app(t);
  for (const path of ['/api/account', '/api/account/export', '/api/leaderboard']) assert.equal((await a.request(path)).status, 401);
  for (const path of ['/api/profile', '/api/settings', '/api/spin', '/api/sessions/revoke-others']) assert.equal((await a.request(path, {
    data: {}
  })).status, 401);
  const cfg = await (await a.request('/api/config')).json();
  assert.equal(cfg.quests.length, 6);
  assert.equal(JSON.stringify(cfg.quests).includes('correct'), false);
  assert.equal(cfg.spinRewards.reduce((n, r) => n + r.chance, 0), 100);
});
test('profile and settings persist through HTTP; updates stay inside the authenticated account', async t => {
  const a = await app(t),
    u = await a.login(),
    v = await a.login();
  const data = {
    displayName: '<img onerror=alert(1)>',
    bio: 'Tester',
    avatar: 'heart',
    revision: u.body.profile.profileRevision
  };
  assert.equal((await a.request('/api/profile', {
    cookie: u.cookie,
    data
  })).status, 200);
  assert.equal((await a.request('/api/profile', {
    cookie: u.cookie,
    data
  })).status, 409);
  assert.equal((await a.request('/api/profile', {
    cookie: u.cookie,
    data: {
      ...data,
      revision: 1,
      userId: v.body.profile.userId
    }
  })).status, 400);
  const pref = {
    theme: 'light',
    reduceMotion: true,
    hideBalance: true,
    timeZone: 'utc',
    leaderboard: true,
    revision: 0
  };
  assert.equal((await a.request('/api/settings', {
    cookie: u.cookie,
    data: pref
  })).status, 200);
  const me = await (await a.request('/api/me', {
    cookie: u.cookie
  })).json();
  assert.equal(me.profile.displayName, 'Member');
  assert.equal(me.profile.settings.theme, 'light');
  assert.equal((await (await a.request('/api/me', {
    cookie: v.cookie
  })).json()).profile.displayName, v.body.profile.displayName);
  const exported = await (await a.request('/api/account/export', {
    cookie: u.cookie
  })).json();
  assert.equal(exported.profile.userId, u.body.profile.userId);
  assert.equal((await a.request('/api/leaderboard?period=bad', {
    cookie: u.cookie
  })).status, 400);
});
test('parallel spins award once; selecting another quest works without trusting client reward', async t => {
  const a = await app(t),
    u = await a.login();
  const results = await Promise.all(Array.from({
    length: 12
  }, () => a.request('/api/spin', {
    cookie: u.cookie,
    data: {
      reward: 999999
    }
  }).then(r => r.json())));
  assert.equal(results.filter(r => r.awarded).length, 1);
  assert.ok(results.every(r => r.reward === results[0].reward));
  assert.equal((await a.store.profile(await a.store.authenticate(u.cookie.split('=')[1]))).points, 2500 + results[0].reward);
  const r = await a.request('/api/quiz/start', {
    cookie: u.cookie,
    data: {
      questId: 'community-v1',
      reward: 100000
    }
  });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).questId, 'community-v1');
  assert.equal((await a.request('/api/quiz/start', {
    cookie: u.cookie,
    data: {
      questId: 'unknown'
    }
  })).status, 404);
});
test('onboarding HTTP gate applies to legacy and new task routes and unlocks after a valid profile', async t => {
  const a = await app(t),
    login = await a.request('/api/auth/sandbox', {
      data: {}
    }),
    cookie = login.headers.get('set-cookie').split(';')[0];
  const before = (await login.json()).profile;
  for (const path of ['/api/daily', '/api/spin', '/api/tasks/start', '/api/tasks/answer', '/api/quiz/start', '/api/quiz/answer', '/api/wallet/challenge']) assert.equal((await a.request(path, {
    cookie,
    data: {}
  })).status, 403, path);
  const data = {
    fullName: 'Example Learner',
    username: 'api_learner',
    email: 'example@example.invalid',
    twitter: 'api_learner',
    discord: 'api.learner',
    privacyAcknowledged: true,
    revision: 0
  };
  assert.equal((await a.request('/api/onboarding', {
    cookie,
    data: {
      ...data,
      email: ''
    }
  })).status, 400);
  const saved = await (await a.request('/api/onboarding', {
    cookie,
    data
  })).json();
  assert.equal(saved.profile.userId, before.userId);
  assert.equal(saved.profile.onboarded, true);
  assert.equal((await a.request('/api/tasks/start', {
    cookie,
    data: {}
  })).status, 200);
  assert.equal((await a.request('/api/wallet/challenge', {
    cookie,
    data: {}
  })).status, 503);
  const ownWallet = await (await a.request('/api/wallet', {
    cookie
  })).json();
  assert.equal(ownWallet.connected, false);
  assert.equal((await a.request('/api/wallet/activity', {
    cookie
  })).status, 409);
});
test('wallet API requires authentication and public manifest contains only app metadata', async t => {
  const a = await app(t);
  for (const path of ['/api/wallet', '/api/wallet/activity']) assert.equal((await a.request(path)).status, 401);
  for (const path of ['/api/wallet/challenge', '/api/wallet/verify', '/api/wallet/disconnect', '/api/onboarding']) assert.equal((await a.request(path, {
    data: {}
  })).status, 401);
  const response = await a.request('/tonconnect-manifest.json'),
    manifest = await response.json();
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
  assert.deepEqual(Object.keys(manifest).sort(), ['iconUrl', 'name', 'privacyPolicyUrl', 'url']);
  assert.equal(manifest.name, 'PRUVO');
  const user = await a.login();
  for (const path of ['/api/kyc', '/api/referral/codes', '/api/admin/kyc']) assert.equal((await a.request(path, {
    cookie: user.cookie,
    data: {}
  })).status, 404);
});
test('bug bounty HTTP reports stay private, reject forgery and safely retry concurrent submissions', async t => {
  const a = await app(t);
  assert.equal((await a.request('/api/bounty/reports')).status, 401);
  assert.equal((await a.request('/api/bounty/reports', {
    data: {}
  })).status, 401);
  const u = await a.login(),
    v = await a.login(),
    data = {
      requestKey: randomUUID(),
      title: 'Test-only privacy issue report',
      area: 'privacy',
      severity: 'medium',
      steps: 'Using two accounts I own, compare the privacy settings before and after saving a changed preference.',
      impact: 'The wrong setting might disclose a test user profile.',
      acknowledged: true
    };
  const results = await Promise.all(Array.from({
    length: 5
  }, () => a.request('/api/bounty/reports', {
    cookie: u.cookie,
    data
  }).then(r => r.json())));
  assert.equal(results.filter(r => r.created).length, 1);
  assert.equal(new Set(results.map(r => r.report.id)).size, 1);
  assert.deepEqual((await (await a.request('/api/bounty/reports', {
    cookie: v.cookie
  })).json()).reports, []);
  assert.equal((await a.request('/api/bounty/reports', {
    cookie: u.cookie,
    data: {
      ...data,
      status: 'resolved'
    }
  })).status, 400);
  const id = results[0].report.id;
  assert.equal((await a.request('/api/bounty/reports/' + id, {
    cookie: v.cookie
  })).status, 404);
  assert.equal((await a.request('/api/admin/bounty', {
    cookie: u.cookie,
    data: {
      id,
      status: 'resolved'
    }
  })).status, 404);
  assert.equal((await a.request('/scripts/bounty.js')).status, 404);
  await a.store.reviewReport(id, 'resolved', 'Fixed and verified using the reported test case.');
  const own = (await (await a.request('/api/bounty/reports', {
    cookie: u.cookie
  })).json()).reports[0];
  assert.equal(own.status, 'resolved');
  assert.match(own.response, /Fixed/);
  const exported = await (await a.request('/api/account/export', {
    cookie: u.cookie
  })).json();
  assert.equal(exported.bugReports[0].id, id);
  assert.equal(JSON.stringify(exported).includes(data.requestKey), false);
});
test('mainnet default config, non-mainnet wallet isolation and ad video range support', async t => {
  const a = await app(t),
    cfg = await (await a.request('/api/config')).json();
  assert.equal(cfg.wallet.chain, '-239');
  assert.equal(cfg.wallet.network, 'mainnet');
  await assert.rejects(async () => await createApp({
    tonNetwork: 'other'
  }), /Invalid TON network/);
  const user = await a.login(),
    uid = await a.store.authenticate(user.cookie.split('=')[1]);
  await a.store.db.prepare('INSERT INTO wallets VALUES(?,?,?,?,?)').run(uid, '0:' + '00'.repeat(32), '-3', 'other-network-address', Date.now());
  const status = await (await a.request('/api/wallet', {
    cookie: user.cookie
  })).json();
  assert.equal(status.connected, false);
  assert.equal(status.network, 'mainnet');
  assert.equal('address' in status, false);
  const r = await a.request('/ads/pruvo-promo.mp4', {
    headers: {
      Range: 'bytes=0-99'
    }
  });
  assert.equal(r.status, 206);
  assert.equal((await r.arrayBuffer()).byteLength, 100);
  assert.match(r.headers.get('content-range'), /^bytes 0-99\//);
  assert.equal((await a.request('/ads/pruvo-promo.mp4', {
    headers: {
      Range: 'bytes=999999999-'
    }
  })).status, 416);
});
test('HTTP spin progression requires separate ad completion and retries award once', async t => {
  let now = Date.parse('2026-11-17T12:00:00Z');
  const a = await app(t, {
      now: () => now
    }),
    u = await a.login();
  for (const path of ['/api/spin/ad/start', '/api/spin/ad/progress']) assert.equal((await a.request(path, {
    data: {}
  })).status, 401);
  const first = await (await a.request('/api/spin', {
    cookie: u.cookie,
    data: {
      slot: 1
    }
  })).json();
  assert.equal(first.profile.spinsToday, 1);
  assert.equal((await a.request('/api/spin', {
    cookie: u.cookie,
    data: {
      slot: 2
    }
  })).status, 403);
  const ad = await (await a.request('/api/spin/ad/start', {
    cookie: u.cookie,
    data: {}
  })).json();
  for (let i = 0; i <= 30; i++) {
    if (i) now += 1000;
    const r = await a.request('/api/spin/ad/progress', {
      cookie: u.cookie,
      data: {
        id: ad.id,
        sequence: i,
        position: i,
        playing: true
      }
    });
    assert.equal(r.status, 200);
  }
  const spins = await Promise.all(Array.from({
    length: 5
  }, () => a.request('/api/spin', {
    cookie: u.cookie,
    data: {
      slot: 2,
      day: ad.day,
      adId: ad.id
    }
  }).then(r => r.json())));
  assert.equal(spins.filter(r => r.awarded).length, 1);
  assert.equal(spins[0].profile.spinsToday, 2);
  assert.equal((await a.request('/api/spin', {
    cookie: u.cookie,
    data: {
      slot: 3,
      adId: ad.id
    }
  })).status, 409);
});

test('public Telegram registration still verifies signatures and HTTPS cookies retain CSRF protection',async t=>{
  const now=Date.now(),a=await app(t,{production:true,botToken:token,botUsername:'pruvo_app_bot',accessMode:'public',origin:'https://app.test',now:()=>now});
  const headers={Host:'app.test',Origin:'https://app.test'};
  const request=(path,{headers,cookie='',data}={})=>new Promise((resolve,reject)=>{
    const req=httpRequest(a.origin+path,{method:data===undefined?'GET':'POST',headers:{...headers,...(cookie?{Cookie:cookie}:{}),...(data===undefined?{}:{'Content-Type':'application/json'})}},res=>{
      res.resume();res.on('end',()=>resolve({status:res.statusCode,headers:{get:key=>Array.isArray(res.headers[key])?res.headers[key].join(';'):res.headers[key]}}));
    });req.on('error',reject);req.end(data===undefined?undefined:JSON.stringify(data));
  });
  assert.equal((await request('/api/auth/telegram',{headers,data:{initData:'forged'}})).status,401);
  const r=await request('/api/auth/telegram',{headers,data:{initData:signedData({now,id:771})}});
  assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/SameSite=None/);assert.match(r.headers.get('set-cookie'),/Secure/);
  const cookie=r.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/api/auth/sandbox',{headers,data:{}})).status,404);
  assert.equal((await request('/api/daily',{headers:{...headers,Origin:'https://attacker.test'},cookie,data:{}})).status,403);
  assert.equal((await request('/api/me',{headers:{...headers,'Sec-Fetch-Site':'cross-site'},cookie})).status,403);
  await assert.rejects(()=>createApp({accessMode:'typo'}),/TELEGRAM_ACCESS/);
});

test('username availability is authenticated, case insensitive, private and rate limited',async t=>{
  const a=await app(t);
  assert.equal((await a.request('/api/account/username?value=learner')).status,401);
  const owner=await a.login(),other=await a.login(),name=owner.body.profile.username;
  const own=await a.request('/api/account/username?value='+name.toUpperCase(),{cookie:owner.cookie});assert.equal((await own.json()).available,true);
  const response=await a.request('/api/account/username?value='+name.toUpperCase(),{cookie:other.cookie}),taken=await response.json();
  assert.equal(taken.available,false);assert.deepEqual(Object.keys(taken).sort(),['available','message','username']);
  for(const value of ['admin','12bad','x','with%20space'])assert.equal((await (await a.request('/api/account/username?value='+value,{cookie:other.cookie})).json()).available,false);
  for(let i=0;i<55;i++)await a.request('/api/account/username?value=valid_name',{cookie:other.cookie});
  assert.equal((await a.request('/api/account/username?value=valid_name',{cookie:other.cookie})).status,429);
});

test('AdsGram config and completion endpoint preserve authentication and origin restrictions',async t=>{
  const a=await app(t,{botToken:token,botUsername:'pruvo_app_bot',accessMode:'public',adsgramBlockId:'60351'});
  const config=await (await a.request('/api/config')).json();assert.deepEqual(config.ads,{provider:'adsgram',blockId:'60351'});
  const page=await a.request('/');assert.ok(page.headers.get('content-security-policy').includes('https://sad.adsgram.ai'));assert.equal((await a.request('/rewarded-ad.js')).status,200);
  assert.equal((await a.request('/api/spin/ad/complete',{data:{id:'fake',completed:true}})).status,401);
  const login=await a.request('/api/auth/telegram',{data:{initData:signedData({id:75001})}}),cookie=login.headers.get('set-cookie').split(';')[0],uid=await a.store.authenticate(cookie.split('=')[1]);await complete(a.store,uid);
  await a.request('/api/spin',{data:{},cookie});
  const ad=await (await a.request('/api/spin/ad/start',{data:{},cookie})).json();assert.equal(ad.kind,'adsgram');
  assert.equal((await a.request('/api/spin/ad/complete',{data:{id:ad.id,completed:true},cookie,headers:{Origin:'https://unrelated.example'}})).status,403);
  assert.equal((await a.request('/api/spin',{data:{slot:2,day:ad.day,adId:ad.id},cookie})).status,403);
  assert.equal((await a.request('/api/spin/ad/complete',{data:{id:ad.id,completed:true},cookie})).status,200);
  const spin=await (await a.request('/api/spin',{data:{slot:2,day:ad.day,adId:ad.id},cookie})).json();assert.equal(spin.awarded,true);
});

test('private portal uses separate authentication, origin checks and server role enforcement',async t=>{
 const key='portal-admin-test-key-123456789012345';const a=await app(t,{portalAdminKey:key});
 assert.equal((await a.request('/api/portal/dashboard')).status,401);
 const user=await a.login();assert.equal((await a.request('/api/portal/dashboard',{cookie:user.cookie})).status,401);
 const rejected=await a.request('/api/portal/login',{data:{code:key},headers:{Origin:'https://attacker.invalid'}});assert.equal(rejected.status,403);
 const r=await a.request('/api/portal/login',{data:{code:key}});assert.equal(r.status,200);const cookie=r.headers.get('set-cookie').split(';')[0];assert.match(r.headers.get('set-cookie'),/HttpOnly; SameSite=Strict; Path=\/api\/portal/);
 const dash=await (await a.request('/api/portal/dashboard',{cookie})).json();assert.equal(dash.role,'admin');
 const invite=await (await a.request('/api/portal/invite',{cookie,data:{name:'Demo brand'}})).json();
 const login=await a.request('/api/portal/login',{data:{code:invite.code}}),brandCookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await a.request('/api/portal/invite',{cookie:brandCookie,data:{name:'Cannot invite'}})).status,403);
 assert.equal((await a.request('/api/portal/offer',{cookie:brandCookie,data:{}})).status,403);
 assert.equal((await a.request('/api/market/rewards',{cookie:brandCookie})).status,401);
 assert.equal((await a.request('/api/market/rewards',{cookie:user.cookie})).status,200);
 assert.equal((await a.request('/api/portal/logout',{cookie,data:{}})).status,200);assert.equal((await a.request('/api/portal/dashboard',{cookie})).status,401);
 for(const path of ['/brands','/admin','/portal.js','/portal.css','/market-ui.js'])assert.equal((await a.request(path)).status,200);
});

test('partner self signup is origin protected and cannot access admin or user APIs',async t=>{
 const a=await app(t),d={name:'Project Owner',email:'brand@example.com',password:'a good unique password'};
 assert.equal((await a.request('/api/portal/signup',{data:d,headers:{Origin:'https://attacker.invalid'}})).status,403);
 const r=await a.request('/api/portal/signup',{data:d});assert.equal(r.status,200);const result=await r.json();assert(result.recovery);assert.equal(result.token,undefined);
 const cookie=r.headers.get('set-cookie').split(';')[0];assert.match(r.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);
 assert.equal((await a.request('/api/portal/dashboard',{cookie})).status,200);
 assert.equal((await a.request('/api/portal/reward-settings',{cookie,data:{}})).status,403);
 assert.equal((await a.request('/api/market/rewards',{cookie})).status,401);
 const project={name:'Demo Project',website:'https://example.com',category:'AI',description:'This project provides a useful service to its target audience.',goal:'Reach new participants.'};
 assert.equal((await a.request('/api/portal/project',{cookie,data:project})).status,200);
 assert.equal((await (await a.request('/api/portal/dashboard',{cookie})).json()).project.website,'https://example.com/');
 await a.request('/api/portal/logout',{cookie,data:{}});assert.equal((await a.request('/api/portal/dashboard',{cookie})).status,401);
 assert.equal((await a.request('/api/portal/signin',{data:d})).status,200);
});

test('Google callback accepts bound cross-site return without opening other cross-site APIs',async t=>{
 const a=await app(t,{googleClientId:'test-client',googleClientSecret:'test-secret',fetcher:async url=>({ok:true,json:async()=>url.endsWith('/token')?{access_token:'token'}:{sub:'12345',email:'google@example.com',email_verified:true,name:'Google Owner'}})});
 assert.equal((await (await a.request('/api/portal/google/config')).json()).enabled,true);
 assert.equal((await a.request('/api/portal/google/start',{data:{},headers:{Origin:'https://attacker.invalid'}})).status,403);
 const start=await a.request('/api/portal/google/start',{data:{}});const cookie=start.headers.get('set-cookie').split(';')[0],url=new URL((await start.json()).url);
 assert.match(start.headers.get('set-cookie'),/HttpOnly; SameSite=Lax/);
 const callback='/api/portal/google/callback?state='+url.searchParams.get('state')+'&code=code';
 // The request helper follows redirects. A successful callback lands on the portal HTML.
 const finished=await a.request(callback,{cookie,headers:{'Sec-Fetch-Site':'cross-site'}});assert.equal(finished.status,200);assert.match(await finished.text(),/Partner workspace/);
 assert.equal((await a.store.db.prepare('SELECT COUNT(*) AS n FROM partner_google').get()).n,1);
 assert.equal((await a.request('/api/portal/dashboard',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
});
test('existing Telegram session refreshes display name from signed launch data without new rewards',async t=>{
 const now=Date.now(),a=await app(t,{botToken:token,botUsername:'pruvo_test_bot',allowlist:['42'],now:()=>now});
 const login=await a.request('/api/auth/telegram',{data:{initData:signedData({now,id:42,name:'Pruvo Hari'})}});
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const before=(await login.json()).profile;
 const refresh=await a.request('/api/account/telegram-name',{cookie,data:{initData:signedData({now,id:42,name:'Harry'})}});
 assert.equal(refresh.status,200);const after=(await refresh.json()).profile;
 assert.equal(after.displayName,'Harry');assert.equal(after.points,before.points);assert.equal(after.userId,before.userId);
 const mismatch=await a.request('/api/account/telegram-name',{cookie,data:{initData:signedData({now,id:43,name:'Other'})}});
 assert.equal(mismatch.status,403);
 const forged=await a.request('/api/account/telegram-name',{cookie,data:{initData:signedData({now,id:42,name:'Harry'}).replace('Harry','Fake')}});
 assert.equal(forged.status,401);
 assert.equal((await (await a.request('/api/me',{cookie})).json()).profile.displayName,'Harry');
});
