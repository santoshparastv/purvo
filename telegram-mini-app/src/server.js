import {createHmac} from 'node:crypto';
import {drain,wake} from './telegram-expiry.js';
import {EarnedTonWithdrawals} from './ton-earnings.js';
import {TonWithdrawals} from './ton-withdrawals.js';
import {reminderReport} from './reminder-reports.js';
import {queueChristmasReminders} from './christmas-reminders.js';
import {queueChallengeReminders} from './challenge-reminders.js';
import {operationsReport} from './operations.js';
import {queueCheckinReminders,verifyReminderCron} from './checkin-reminders.js';
import {Christmas} from './christmas.js';
import {Challenge,CHALLENGE} from './challenge.js';
import {Broadcasts} from './broadcasts.js';
import {listSocialTasks,saveSocialTask,socialAction,socialReviews} from './social-tasks.js';
import {UserAudit,clientIP} from './user-audit.js';
import {AdminAuth} from './admin-auth.js';
import {Analytics} from './analytics.js';
import {TaskReports} from './task-reports.js';
import {PartnerGoogle} from './partner-google.js';
import {rewardPolicy} from './reward-policy.js';
import {recordActivity,referralTeam,pingReferral,pingAllReferrals} from './growth.js';
import {Market} from './market.js';
import {configureRewardedAds,completeRewardedAd} from './rewarded-ads.js';
import { createServer } from 'node:http';
import {isIP} from 'node:net';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { Store } from './store.js';
import { WalletService } from './wallet.js';
import { validateTelegram, HttpError, digest } from './auth.js';
import { publicQuest, quests, spinRewards } from './content.js';
import {verifyWebhook, handleTelegramUpdate} from './telegram.js';
import {flushNotifications,notificationSettings,migrateNotificationDefaults} from './notifications.js';
import {createReferralService} from './referrals.js';
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const staticFiles = new Map([['/pruvo-invite-logo.jpg', ['public/pruvo-invite-logo.jpg', 'image/jpeg']],['/pruvo-home-symbol.png', ['public/pruvo-home-symbol.png', 'image/png']],['/', ['public/index.html', 'text/html; charset=utf-8']], ['/app.js', ['public/app.js', 'text/javascript; charset=utf-8']], ['/styles.css', ['public/styles.css', 'text/css; charset=utf-8']], ['/favicon.svg', ['public/favicon.svg', 'image/svg+xml']], ['/wallet.js', ['public/wallet.js', 'text/javascript; charset=utf-8']], ['/bounty.js', ['public/bounty.js', 'text/javascript; charset=utf-8']], ['/rewarded-ad.js', ['public/rewarded-ad.js', 'text/javascript; charset=utf-8']], ['/spin-ad.js', ['public/spin-ad.js', 'text/javascript; charset=utf-8']], ['/ads/pruvo-promo.mp4', ['public/ads/pruvo-promo.mp4', 'video/mp4']], ['/wallet-icon.png', ['public/wallet-icon.png', 'image/png']], ['/privacy', ['public/privacy.html', 'text/html; charset=utf-8']], ['/username.js', ['public/username.js', 'text/javascript; charset=utf-8']], ['/privacy.js', ['public/privacy.js', 'text/javascript; charset=utf-8']], ['/vendor/tonconnect-ui.min.js', ['node_modules/@tonconnect/ui/dist/tonconnect-ui.min.js', 'text/javascript; charset=utf-8']]]);
for(const [path,file,type] of [['/brands','portal.html','text/html'],['/admin','portal.html','text/html'],['/portal.js','portal.js','text/javascript'],['/portal.css','portal.css','text/css'],['/market-ui.js','market-ui.js','text/javascript']])staticFiles.set(path,['public/'+file,type+'; charset=utf-8']);
function writeJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}
function body(req,maxBytes=16384) {
  if(req.body!==undefined){
    if(req.headers['content-type']?.split(';')[0]!=='application/json')return Promise.reject(new HttpError(415,'Use application/json.'));
    if(!req.body||Array.isArray(req.body)||typeof req.body!=='object')return Promise.reject(new HttpError(400,'Invalid JSON object.'));
    if(Buffer.byteLength(JSON.stringify(req.body))>maxBytes)return Promise.reject(new HttpError(413,'Request too large.'));
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') return reject(new HttpError(415, 'Use application/json.'));
    let raw = '',
      size = 0,
      failed = false;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        if (!failed) reject(new HttpError(413, 'Request too large.'));
        failed = true;
        raw = '';
      } else if (!failed) raw += chunk;
    });
    req.on('end', () => {
      if (failed) return;
      try {
        const v = JSON.parse(raw || '{}');
        if (!v || Array.isArray(v) || typeof v !== 'object') throw Error();
        resolve(v);
      } catch {
        reject(new HttpError(400, 'Invalid JSON object.'));
      }
    });
    req.on('error', () => reject(new HttpError(400, 'Request interrupted.')));
  });
}
function cookieToken(req) {
  return req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith('pruvo_session='))?.slice(14);
}
export async function createApp({
  database = ':memory:',
  now = Date.now,
  botToken = '',
  botUsername = '',
  allowlist = [],
  accessMode = 'invite',
  databaseOptions = {},
  vercel = false,
  origin = '',
  production = false,
  sandbox = !botToken && !production,
  tonNetwork = 'mainnet',
  withdrawalPilot = false,
  tonWithdrawals = false,
  mainnetTest = null,
  pilotChallengeClosed = false,
  payoutTreasury = '',
  tonRpcUrl = '',
  tonApiKey = '',
  adsgramBlockId = '',
  portalAdminKey = '',
  googleClientId = '',
  googleClientSecret = '',
  cronSecret = '',
  fetcher = fetch
} = {}) {
  if(!['invite','public'].includes(accessMode))throw Error('TELEGRAM_ACCESS must be invite or public.');
  if (production && (!botToken || !origin.startsWith('https://') || (accessMode==='invite'&&!allowlist.length))) throw new Error('Production requires BOT_TOKEN, an HTTPS APP_ORIGIN and TELEGRAM_ALLOWLIST.');
  if (sandbox && (production || botToken)) throw new Error('Sandbox must be isolated from Telegram authentication.');
  if (botUsername && !/^[A-Za-z0-9_]{5,32}$/.test(botUsername)) throw new Error('Invalid BOT_USERNAME.');
  if (origin && new URL(origin).origin !== origin) throw new Error('APP_ORIGIN must be an origin without a path or trailing slash.');
  if(tonWithdrawals&&(!production||sandbox||withdrawalPilot||mainnetTest||tonNetwork!=='mainnet'||!payoutTreasury))throw Error('Live withdrawals require production mainnet configuration.');
  if(mainnetTest&&(!withdrawalPilot||tonNetwork!=='mainnet'))throw Error('Mainnet test requires isolated withdrawal pilot.');
  if(withdrawalPilot&&(production||!sandbox||vercel||databaseOptions.pool||/^postgres/.test(database)))throw Error('Withdrawal pilot requires an isolated local sandbox database.');
  const store = await Store.open(database, now, databaseOptions);
  let market;try{market=new Market(store,portalAdminKey);}catch(error){await store.close();throw error;}
  market.adminAuth=new AdminAuth(market);
  try{await market.adminAuth.initialize();}catch(error){await store.close();throw error;}
  const broadcasts=new Broadcasts(store,market,{botToken,origin,fetcher});
  try{await broadcasts.initialize();}catch(error){await store.close();throw error;}
  const challenge=new Challenge(store);
  const christmas=new Christmas(store,{preview:sandbox,live:tonWithdrawals});
  try{await challenge.initialize();await christmas.initialize();}catch(error){await store.close();throw error;}
  const userAudit=new UserAudit(store,market);
  try{await userAudit.initialize();}catch(error){await store.close();throw error;}
  await migrateNotificationDefaults(store);
  const analytics=new Analytics(store);
  const taskReports=new TaskReports(store);
  try{await analytics.initialize();await taskReports.initialize();}catch(error){await store.close();throw error;}
  const google=new PartnerGoogle(market,{clientId:googleClientId,clientSecret:googleClientSecret,fetcher});
  let ads;
  try{ads=configureRewardedAds(store,adsgramBlockId);}catch(error){await store.close();throw error;}
  const referrals=createReferralService({store,botToken,botUsername,origin,fetcher});
  const deliverNotifications=async()=>{
    try{await flushNotifications({store,christmas,botToken,origin,fetcher});}
    catch{console.error('Telegram updates are pending retry.');}
  };
  let wallet;
  try { wallet = await WalletService.open(store, {
    network: tonNetwork,
    rpcUrl: tonRpcUrl,
    apiKey: tonApiKey,
    fetcher
  }); } catch(error) { await store.close(); throw error; }
  let withdrawals;try{withdrawals=tonWithdrawals?new EarnedTonWithdrawals(store,challenge,wallet,{treasury:payoutTreasury}):new TonWithdrawals(store,challenge,wallet,{enabled:withdrawalPilot,mainnetTest,treasury:payoutTreasury,closeAt:withdrawalPilot&&pilotChallengeClosed?0:CHALLENGE.end});await withdrawals.initialize();}catch(error){await store.close();throw error;}
  const handler = async (req, res) => {
    let activityRecord=null;
    const json=async(res,status,data)=>{
      if(activityRecord){const event=activityRecord;activityRecord=null;try{await userAudit.record({...event,status});}catch{console.error('User activity recording unavailable.');}}
      return writeJson(res,status,data);
    };
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://telegram.org https://sad.adsgram.ai; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https: wss:; media-src 'self' https://*.adsgram.ai blob:; frame-src https://*.adsgram.ai; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org");
    const expectedOrigin = origin || `http://127.0.0.1:${req.socket.localPort}`;
    const expected = new URL(expectedOrigin);
    const setCookie = token => res.setHeader('Set-Cookie', `pruvo_session=${token}; HttpOnly; SameSite=${expected.protocol==='https:'?'None':'Strict'}; Path=/; Max-Age=${token ? 604800 : 0}${expected.protocol === 'https:' ? '; Secure' : ''}`);
    try {
      if(new URL(req.url,expectedOrigin).pathname==='/api/cron/telegram-expiry'){
        if(req.headers['x-pruvo-expiry']&&botToken){
          verifyReminderCron('Bearer '+req.headers['x-pruvo-expiry'],createHmac('sha256',botToken).update('pruvo:expiry-only:v1').digest('hex'));
        }else verifyReminderCron(req.headers.authorization,cronSecret);
        if(!botToken||process.env.VERCEL_ENV!=='production')throw new HttpError(403,'Unavailable');
        const processed=await drain(store.db,botToken);
        const buckets=await store.db.prepare('SELECT DISTINCT CAST(due_at/60000 AS BIGINT) AS bucket FROM telegram_expiry WHERE state=0 AND due_at>? ORDER BY bucket LIMIT 100').all(store.now());
        for(const b of buckets)await wake((Number(b.bucket)+1)*60000);
        return json(res,200,{processed,buckets:buckets.length});
      }
      if(new URL(req.url,expectedOrigin).pathname==='/api/cron/checkin-reminders'){
        if(req.method!=='GET')throw new HttpError(405,'Method not allowed.');
        verifyReminderCron(req.headers.authorization,cronSecret);
        if(!botToken)throw new HttpError(503,'Telegram delivery is unavailable.');
        if(new URL(req.url,expectedOrigin).searchParams.get('dryRun')==='1'){
          const {settings}=await christmas.settings();
          const subscribers=await store.db.prepare('SELECT COUNT(*) AS n FROM telegram_subscribers WHERE enabled=1').get();
          return json(res,200,{ok:true,dryRun:true,schedule:'0 12 * * *',activityProgress:{enabled:christmas.enabled,start:settings.start,end:settings.end},christmas:await queueChristmasReminders(christmas,{dryRun:true}),enabledSubscribers:Number(subscribers.n)});
        }
        const deadline=Date.now()+45000;
        const winter=await queueChristmasReminders(christmas);
        const progress=winter??await queueChallengeReminders(store);
        const oldChallengeActive=store.now()>=CHALLENGE.start&&store.now()<CHALLENGE.end;
        const queued=winter||oldChallengeActive?{queued:0}:await queueCheckinReminders(store);
        await Promise.all(Array.from({length:3},()=>flushNotifications({store,christmas,botToken,origin:expectedOrigin,fetcher,limit:1000,deadline,pauseMs:200})));
        const pending=await store.db.prepare("SELECT COUNT(*) AS n FROM telegram_outbox WHERE status='pending' AND (event_key LIKE 'checkin-reminder:%' OR event_key LIKE 'activity-progress:%' OR event_key LIKE 'challenge-update:%')").get();
        return json(res,200,{ok:true,...queued,...progress,pending:Number(pending.n)});
      }
      if (req.headers.host !== expected.host) throw new HttpError(403, 'Unrecognized host. Use the configured app URL.');
      if (new URL(req.url, expectedOrigin).pathname === '/api/telegram/webhook') {
        if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
        verifyWebhook(req.headers['x-telegram-bot-api-secret-token'], botToken);
        await handleTelegramUpdate(await body(req), {store, botToken, botUsername, origin: expectedOrigin, fetcher});
        await deliverNotifications();
        return json(res, 200, {ok: true});
      }
      if (req.headers['sec-fetch-site'] === 'cross-site' && req.url.startsWith('/api/') && !(req.method==='GET' && new URL(req.url,expectedOrigin).pathname==='/api/portal/google/callback')) throw new HttpError(403, 'Cross-site API requests are not allowed.');
      const url = new URL(req.url, expectedOrigin),
        path = url.pathname;
      if (path.startsWith('/api/')) {
        const token=cookieToken(req), uid=await store.authenticate(token);
        const forwarded=vercel?req.headers['x-vercel-forwarded-for']:null;
        const ip=typeof forwarded==='string'&&isIP(forwarded)?forwarded:(req.socket?.remoteAddress||'unknown');
        const isAuth=path.startsWith('/api/auth');
        const key=digest(isAuth||!uid?'ip:'+ip:'user:'+uid)+(isAuth?':auth':':api');
        const rate=await store.consumeRateLimit(key,isAuth?15:300);
        if(!rate.allowed){res.setHeader('Retry-After',String(rate.retryAfter));throw new HttpError(429,'Too many requests. Try again in a minute.');}
        if (req.method === 'POST' && req.headers.origin !== expectedOrigin) throw new HttpError(403, 'Request origin did not match.');
        if(path.startsWith('/api/portal/')){
          const portalToken=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith('pruvo_portal='))?.slice(13);
          const portalCookie=value=>res.setHeader('Set-Cookie',`pruvo_portal=${value}; HttpOnly; SameSite=Strict; Path=/api/portal; Max-Age=${value?86400:0}${expected.protocol==='https:'?'; Secure':''}`);
          if(path==='/api/portal/google/config'&&req.method==='GET')return json(res,200,{enabled:google.enabled});
          if(['/api/portal/google/start','/api/portal/google/link'].includes(path)&&req.method==='POST'){
            const limit=await store.consumeRateLimit('google-auth:'+digest(ip),5);if(!limit.allowed)throw new HttpError(429,'Too many attempts. Try again shortly.');
            if(path.endsWith('/link')&&!portalToken)throw new HttpError(401,'Sign in first.');
            const started=await google.begin(expectedOrigin,path.endsWith('/link')?portalToken:undefined);
            res.setHeader('Set-Cookie',`pruvo_google=${started.browser}; HttpOnly; SameSite=Lax; Path=/api/portal/google; Max-Age=600${expected.protocol==='https:'?'; Secure':''}`);
            return json(res,200,{url:started.url});
          }
          if(path==='/api/portal/google/callback'&&req.method==='GET'){
            const browser=req.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith('pruvo_google='))?.slice(13);
            const clear=`pruvo_google=; HttpOnly; SameSite=Lax; Path=/api/portal/google; Max-Age=0${expected.protocol==='https:'?'; Secure':''}`;
            try{const signed=await google.finish(expectedOrigin,url.searchParams,browser);portalCookie(signed);res.setHeader('Set-Cookie',[res.getHeader('Set-Cookie'),clear]);res.writeHead(303,{'Location':'/brands','Cache-Control':'no-store'});res.end();return;}
            catch(error){res.setHeader('Set-Cookie',clear);const reason=error instanceof HttpError?error.message:'Google sign-in failed. Try again.';res.writeHead(303,{'Location':'/brands?auth_error='+encodeURIComponent(reason),'Cache-Control':'no-store'});res.end();return;}
          }
          if(['/api/portal/signup','/api/portal/signin','/api/portal/recover'].includes(path)&&req.method==='POST'){
            const limit=await store.consumeRateLimit('partner-auth:'+digest(ip),5);if(!limit.allowed)throw new HttpError(429,'Too many attempts. Try again in a minute.');
            const d=await body(req),action=path.split('/').pop();
            const accountLimit=await store.consumeRateLimit('partner-email:'+digest(String(d.email||'').trim().toLowerCase()),5);if(!accountLimit.allowed)throw new HttpError(429,'Too many attempts. Try again in a minute.');
            const result=await market[action](d);portalCookie(typeof result==='string'?result:result.token);
            return json(res,200,{ok:true,...(result.recovery?{recovery:result.recovery}:{})});
          }
          if(path==='/api/portal/admin-signin'&&req.method==='POST'){
            const d=await body(req);const limit=await store.consumeRateLimit('admin-signin:'+digest(ip),5);if(!limit.allowed)throw new HttpError(429,'Too many attempts. Try again in a minute.');
            const accountLimit=await store.consumeRateLimit('admin-account-signin',15);if(!accountLimit.allowed)throw new HttpError(429,'Too many attempts. Try again shortly.');
            portalCookie(await market.adminAuth.login(d));return json(res,200,{ok:true});
          }
          if(path==='/api/portal/login'&&req.method==='POST'){
            const limit=await store.consumeRateLimit('portal-login:'+digest(ip),8);if(!limit.allowed)throw new HttpError(429,'Too many attempts. Try again in a minute.');
            portalCookie(await market.login((await body(req)).code));return json(res,200,{ok:true});
          }
          const actor=await market.auth(portalToken);if(!actor)throw new HttpError(401,'Sign in to your dashboard.');
          if(req.method==='POST'&&['/api/portal/admin-setup','/api/portal/admin-password'].includes(path)){
            const limit=await store.consumeRateLimit('admin-password:'+digest(portalToken),5);if(!limit.allowed)throw new HttpError(429,'Too many attempts. Try again shortly.');
            const d=await body(req);portalCookie(await market.adminAuth[path.endsWith('setup')?'setup':'change'](actor,d));return json(res,200,{ok:true});
          }
          if(actor.must_change&&path!=='/api/portal/logout'){
            if(path==='/api/portal/dashboard'&&req.method==='GET')return json(res,200,{role:'admin',mustChangePassword:true});
            throw new HttpError(403,'Change your temporary password first.');
          }
          if(path==='/api/portal/christmas'&&['GET','POST'].includes(req.method))
            return json(res,200,await christmas.admin(actor,req.method==='POST'?await body(req):undefined));
          if(path==='/api/portal/social-review'&&req.method==='POST')return json(res,200,await socialReviews(store,market,actor,await body(req)));
          if(path==='/api/portal/social-tasks'){
            if(actor.role!=='admin')throw new HttpError(403,'Admin access required.');
            if(req.method==='GET')return json(res,200,{tasks:await listSocialTasks(store,true),reviews:await socialReviews(store,market,actor)});
            if(req.method==='POST')return json(res,200,await saveSocialTask(store,market,actor,await body(req)));
          }
          if(path==='/api/portal/ton-withdrawals'&&req.method==='GET')return json(res,200,await withdrawals.report(actor));
          if(path==='/api/portal/ton-withdrawal-review'&&req.method==='POST')return json(res,200,await withdrawals.review(actor,await body(req)));
          if(path==='/api/portal/ton-withdrawal-confirm'&&req.method==='POST')return json(res,200,await withdrawals.confirm(actor,await body(req)));
          if(path==='/api/portal/reminders'&&req.method==='GET')return json(res,200,await reminderReport(store,actor,url.searchParams,christmas));
          if(path==='/api/portal/operations'&&req.method==='GET')return json(res,200,await operationsReport(store,actor));
          if(path==='/api/portal/challenge-member'&&req.method==='GET'){
            if(actor.role!=='admin')throw new HttpError(403,'Admin access required.');
            const id=url.searchParams.get('id');if(!id||id.length>100)throw new HttpError(400,'Select a valid user.');
            return json(res,200,await challenge.status(id));
          }
          if(path==='/api/portal/challenge'&&req.method==='GET')return json(res,200,await challenge.report(actor,url.searchParams));
          if(path==='/api/portal/challenge-partner'&&req.method==='POST')return json(res,200,await challenge.configure(actor,await body(req)));
          if(path==='/api/portal/challenge-review'&&req.method==='POST')return json(res,200,await challenge.review(actor,await body(req)));
          if(path==='/api/portal/broadcasts'&&req.method==='GET')return json(res,200,await broadcasts.report(actor));
          if(path==='/api/portal/broadcasts'&&req.method==='POST')return json(res,200,await broadcasts.create(actor,await body(req,2900000)));
          if(path==='/api/portal/broadcast-remaining'&&req.method==='POST')return json(res,200,await broadcasts.extend(actor,await body(req)));
          if(path==='/api/portal/broadcast-retry'&&req.method==='POST')return json(res,200,await broadcasts.retry(actor,await body(req)));
          if(path==='/api/portal/broadcast-process'&&req.method==='POST'){await body(req);return json(res,200,await broadcasts.process(actor));}
          if(path==='/api/portal/user-team'&&req.method==='GET')return json(res,200,await userAudit.team(actor,url.searchParams));
          if(path==='/api/portal/users'&&req.method==='GET')return json(res,200,await userAudit.search(actor,url.searchParams));
          if(path==='/api/portal/user-history'&&req.method==='GET'){
            const detail=await userAudit.detail(actor,url.searchParams);
            const profile=await store.profile(detail.user.id);
            return json(res,200,{...detail,snapshot:{points:profile.points,streak:profile.streak,spinsToday:profile.spinsToday,spinPointsToday:profile.spinPointsToday,dailyClaimed:profile.dailyClaimed,socialCompleted:profile.completedSocialTaskIds?.length||0}});
          }
          if(path==='/api/portal/analytics'&&req.method==='GET')return json(res,200,await analytics.report(actor,url.searchParams));
          if(path==='/api/portal/analytics-tasks'&&req.method==='GET')return json(res,200,await taskReports.report(actor,url.searchParams));
          if(path==='/api/portal/dashboard'&&req.method==='GET')return json(res,200,{...await market.dashboard(actor),withdrawalPilot:withdrawalPilot||tonWithdrawals});
          if(req.method==='POST'){
            const data=await body(req);
            if(path==='/api/portal/logout'){await store.db.prepare('DELETE FROM market_sessions WHERE hash=?').run(digest(portalToken));portalCookie('');return json(res,200,{ok:true});}
            const actions={'project':'project','reward-settings':'updateRewards','task':'createTask','task-reward':'updateTaskReward','invite':'invite','disable-brand':'disableBrand','campaign':'createCampaign','pause-campaign':'pauseCampaign','review':'reviewCampaign','offer':'createOffer','pause-offer':'pauseOffer','fulfill':'fulfill'};
            const action=actions[path.slice('/api/portal/'.length)];if(Object.hasOwn(actions,path.slice('/api/portal/'.length)))return json(res,200,await market[action](actor,data));
          }
          throw new HttpError(404,'Dashboard route not found.');
        }
        if (req.method === 'GET' && path === '/api/health') return json(res, 200, {
          ok: true,
          mode: 'points-alpha'
        });
        if (req.method === 'GET' && path === '/api/config') {
          const rules=await rewardPolicy(store);
          const configuredQuests=quests.map(q=>({...publicQuest(q),reward:rules.taskRewards[q.id]}));
          return json(res, 200, {
          name: 'PRUVO',
          version: '0.15.1',
          withdrawalPilot,
          tonWithdrawals:withdrawalPilot||tonWithdrawals,
          sandbox,
          telegramEnabled: !!botToken,
          botUsername,
          ads,
          wallet: {
            enabled: expected.protocol === 'https:' || withdrawalPilot,
            network: wallet.network,
            chain: wallet.chain,
            manifestUrl: expectedOrigin + '/tonconnect-manifest.json'
          },
          quest: configuredQuests[0],
          quests: configuredQuests,
          socialTasks:await listSocialTasks(store),
          spinRewards
        });
        }
        if(req.method==='GET'&&path==='/api/social-tasks')return json(res,200,{tasks:await listSocialTasks(store)});
        if (req.method === 'POST' && path === '/api/auth/sandbox') {
          await body(req);
          if (!sandbox) throw new HttpError(404, 'Not found.');
          const existing = await store.authenticate(cookieToken(req));
          if (existing && (await store.profile(existing)).kind === 'sandbox') return json(res, 200, {
            profile: await store.profile(existing)
          });
          const result = await store.sandbox();
          setCookie(result.token);
          return json(res, 200, {
            profile: result.profile
          });
        }
        if (req.method === 'POST' && path === '/api/auth/telegram') {
          if (!botToken) throw new HttpError(404, 'Telegram is not configured.');
          const data = await body(req),
            identity = validateTelegram(data.initData, botToken, now());
          if (accessMode==='invite'&&!allowlist.includes(identity.id)) throw new HttpError(403, 'This alpha is invitation-only.');
          const result = await store.telegram(identity);
          setCookie(result.token);
          activityRecord={uid:await store.authenticate(result.token),method:req.method,path,ip:clientIP(req,vercel),agent:String(req.headers['user-agent']||'')};
          await deliverNotifications();
          return json(res, 200, {
            profile: result.profile
          });
        }
        if (!uid || (await store.db.prepare('SELECT kind FROM users WHERE id=?').get(uid))?.kind !== (sandbox ? 'sandbox' : 'telegram')) throw new HttpError(401, 'Your session has ended. Reload to sign in.');
        activityRecord={uid,method:req.method,path,ip:clientIP(req,vercel),agent:String(req.headers['user-agent']||'')};
        await recordActivity(store,uid);
        await market.visit(uid);
        if(req.method==='GET'&&path==='/api/christmas')return json(res,200,await christmas.run(uid));
        if(req.method==='POST'&&/^\/api\/christmas\/(join|submit|open|visit|confirm)$/.test(path))
          return json(res,200,await christmas.run(uid,path.split('/').pop(),await body(req)));
        if(req.method==='GET'&&path==='/api/ton-reward')return json(res,200,await withdrawals.status(uid));
        if(req.method==='POST'&&path==='/api/ton-withdrawal'){return json(res,200,await withdrawals.request(uid,await body(req)));}
        if(req.method==='GET'&&path==='/api/challenge/interest')return json(res,200,await challenge.interestStatus(uid));
        if(req.method==='GET'&&path==='/api/challenge')return json(res,200,await challenge.status(uid));
        if(req.method==='GET'&&path==='/api/market/campaigns')return json(res,200,{campaigns:await market.campaigns(uid)});
        if(req.method==='GET'&&path==='/api/market/rewards')return json(res,200,await market.rewards(uid));
        if (req.method === 'GET' && path === '/api/notifications') return json(res,200,await notificationSettings(store,uid));
        if(req.method==='GET'&&path==='/api/referrals/team')return json(res,200,await referralTeam(store,uid,Number(url.searchParams.get('offset')||0)));
        if (req.method === 'GET' && path === '/api/referrals/invite') return json(res,200,await referrals.invite(uid));
        if (req.method === 'GET' && path === '/api/me') return json(res, 200, {
          profile: await store.profile(uid)
        });
        if(req.method==='GET'&&path==='/api/account/username'){
          const rate=await store.consumeRateLimit('username:'+uid,60);
          if(!rate.allowed)throw new HttpError(429,'Please wait a minute before checking another username.');
          return json(res,200,await store.usernameAvailability(uid,url.searchParams.get('value')));
        }
        if (req.method === 'GET' && path === '/api/account') return json(res, 200, await store.account(uid, token));
        if (req.method === 'GET' && path === '/api/account/export') return json(res, 200, {
          ...(await store.exportAccount(uid)),
          telegramUpdates:await notificationSettings(store,uid),
          wallet: await wallet.status(uid)
        });
        if (req.method === 'GET' && path === '/api/wallet') return json(res, 200, await wallet.status(uid));
        if (req.method === 'GET' && path === '/api/wallet/balance') {
          await store.requireOnboarding(uid);
          return json(res,200,await wallet.balance(uid));
        }
        if (req.method === 'GET' && path === '/api/wallet/activity') {
          await store.requireOnboarding(uid);
          return json(res, 200, await wallet.activity(uid));
        }
        if (req.method === 'GET' && path === '/api/leaderboard') return json(res, 200, await store.leaderboard(uid, url.searchParams.get('period') || 'all',url.searchParams.get('mode') || 'points'));
        if (req.method === 'GET' && path === '/api/history') return json(res, 200, {
          entries: await store.history(uid)
        });
        if (req.method === 'GET' && path === '/api/bounty/reports') return json(res, 200, {
          reports: await store.reports(uid)
        });
        if (req.method === 'POST') {
          const data = await body(req);
          if(path==='/api/account/telegram-name'){
            if(!botToken)throw new HttpError(404,'Telegram is not configured.');
            const identity=validateTelegram(data.initData,botToken,now());
            const user=await store.db.prepare('SELECT telegram_id FROM users WHERE id=? AND kind=?').get(uid,'telegram');
            if(!user||String(user.telegram_id)!==identity.id)throw new HttpError(403,'Telegram account does not match this session.');
            const rate=await store.consumeRateLimit('telegram-name:'+uid,6);
            if(!rate.allowed)throw new HttpError(429,'Please wait before refreshing your Telegram name.');
            await store.tx(async()=>{
              await store.db.prepare('UPDATE users SET name=? WHERE id=?').run(identity.telegramName||identity.firstName,uid);
              await store.db.prepare('INSERT INTO telegram_names(user_id,username) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username').run(uid,identity.username||null);
            });
            return json(res,200,{profile:await store.profile(uid)});
          }
          if(path==='/api/challenge/interest')return json(res,200,await challenge.registerInterest(uid));
          if(path==='/api/challenge/join')return json(res,200,await challenge.join(uid));
          if(path==='/api/challenge/partner')return json(res,200,await challenge.submit(uid,data));
          if(path==='/api/market/start')return json(res,200,await market.start(uid,data));
          if(path==='/api/market/answer')return json(res,200,await market.answer(uid,data));
          if(path==='/api/market/redeem')return json(res,200,await market.redeem(uid,data));
          if(path==='/api/notifications')return json(res,200,await notificationSettings(store,uid,data.enabled));
          if(path==='/api/referrals/ping-all'){const result=await pingAllReferrals(store,uid);await deliverNotifications();return json(res,200,result);}
          if(path==='/api/referrals/ping'){const result=await pingReferral(store,uid,data);await deliverNotifications();return json(res,200,result);}
          if(path==='/api/referrals/share'){
            const rate=await store.consumeRateLimit('share:'+uid,10);
            if(!rate.allowed)throw new HttpError(429,'Please wait a minute before preparing another invite.');
            return json(res,200,await referrals.prepare(uid));
          }
          if (path === '/api/bounty/reports') return json(res, 200, await store.submitReport(uid, data));
          if (path === '/api/onboarding') return json(res, 200, await store.saveIdentity(uid, data));
          if (path === '/api/wallet/challenge' || path === '/api/wallet/verify') {
            await store.requireOnboarding(uid);
            if (expected.protocol !== 'https:' && !(withdrawalPilot && ['localhost','127.0.0.1'].includes(expected.hostname))) throw new HttpError(503, 'Wallet connection requires an HTTPS app address.');
            return json(res, 200, path.endsWith('/challenge') ? await wallet.challenge(uid, token) : await wallet.link(uid, token, data, expected.hostname));
          }
          if (path === '/api/wallet/disconnect') return json(res, 200, await wallet.disconnect(uid));
          if (path === '/api/profile') return json(res, 200, await store.updateProfile(uid, data));
          if (path === '/api/settings') return json(res, 200, await store.updateSettings(uid, data));
          if(path==='/api/spin/ad/start'){
            const rate=await store.consumeRateLimit('ad-start:'+uid,10);
            if(!rate.allowed)throw new HttpError(429,'Please wait a minute before loading another ad.');
            return json(res,200,await store.startSpinAd(uid,token));
          }
          if(path==='/api/spin/ad/complete')return json(res,200,await completeRewardedAd(store,uid,token,data));
          if (path === '/api/spin/ad/progress') return json(res, 200, await store.spinAdProgress(uid, token, data));
          if (path === '/api/spin/prepare') return json(res,200,await store.prepareSpin(uid));
          if (path === '/api/spin') return json(res, 200, await store.spin(uid, data, token));
          if (path === '/api/sessions/revoke-others') return json(res, 200, await store.revokeOthers(uid, token));
          if(path==='/api/social/submit')return json(res,200,await socialAction(store,uid,data,'submit'));
          if(path==='/api/social/start'||path==='/api/social/claim')return json(res,200,await socialAction(store,uid,data,path.endsWith('/claim')));
          if (path === '/api/daily') return json(res, 200, await store.daily(uid));
          if (path === '/api/tasks/start' || path === '/api/quiz/start') return json(res, 200, await store.start(uid, data.questId));
          if (path === '/api/tasks/answer' || path === '/api/quiz/answer') {
            const result=await store.answer(uid,data);
            if(result.done)await deliverNotifications();
            return json(res,200,result);
          }
          if (path === '/api/logout') {
            await store.db.prepare('DELETE FROM wallet_challenges WHERE session_hash=?').run(digest(token));
            await store.logout(token);
            setCookie('');
            return json(res, 200, {
              ok: true
            });
          }
        }
        throw new HttpError(404, 'API route not found.');
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'Method not allowed.');
      if (path === '/tonconnect-manifest.json') {
        res.setHeader('Access-Control-Allow-Origin', '*');
        return json(res, 200, {
          url: expectedOrigin,
          name: 'PRUVO',
          iconUrl: expectedOrigin + '/wallet-icon.png',
          privacyPolicyUrl: expectedOrigin + '/privacy'
        });
      }
      if (path === '/wallet-icon.png') res.setHeader('Access-Control-Allow-Origin', '*');
      const download = path === '/downloads/PRUVO-Website-V0.svg';
      const file = download ? ['public/pruvo-website-v0.svg','image/svg+xml'] : staticFiles.get(path);
      if (download) res.setHeader('Content-Disposition', 'attachment; filename="PRUVO-Website-V0.svg"');
      if (!file) throw new HttpError(404, 'Not found.');
      const bytes = await readFile(join(root, file[0]));
      if (file[1] === 'video/mp4') {
        res.setHeader('Accept-Ranges', 'bytes');
        if (req.headers.range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
          let start = 0,
            end = bytes.length - 1;
          if (match && match[1]) {
            start = Number(match[1]);
            if (match[2]) end = Math.min(Number(match[2]), end);
          } else if (match && match[2]) start = Math.max(0, bytes.length - Number(match[2]));
          if (!match || !match[1] && !match[2] || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= bytes.length || end < start) {
            res.writeHead(416, {
              'Content-Range': `bytes */${bytes.length}`
            });
            return res.end();
          }
          res.writeHead(206, {
            'Content-Type': file[1],
            'Content-Length': end - start + 1,
            'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
            'Cache-Control': 'no-cache'
          });
          return res.end(req.method === 'HEAD' ? undefined : bytes.subarray(start, end + 1));
        }
      }
      res.writeHead(200, {
        'Content-Type': file[1],
        'Content-Length': bytes.length,
        'Cache-Control': 'no-cache'
      });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch (e) {
      if (res.headersSent) {
        res.end();
        return;
      }
      const status = e instanceof HttpError ? e.status : e.code === 'ENOENT' ? 404 : 500;
      if (status === 500) console.error('Request failed:', e.name); // Do not log requests, auth payloads or secrets.
      return json(res, status, {
        error: status === 500 ? 'Something went wrong. Please retry.' : e.code === 'ENOENT' ? 'Document unavailable.' : e.message
      });
    }
  };
  const server=createServer(handler);
  server.requestTimeout = 20000;
  server.headersTimeout = 15000;
  return {
    server,
    handler,
    store,
    wallet
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000),
    host = process.env.HOST || '127.0.0.1';
  const botToken = process.env.BOT_TOKEN || '',
    production = process.env.NODE_ENV === 'production';
  const origin = process.env.APP_ORIGIN || `http://127.0.0.1:${port}`;
  const localHosts = ['127.0.0.1', 'localhost', '::1'];
  if (!botToken && (!localHosts.includes(host) || !localHosts.includes(new URL(origin).hostname))) throw new Error('Sandbox is local-only. Configure Telegram authentication before public hosting.');
  const {
    server,
    store
  } = await createApp({
    database: process.env.DATABASE_URL || process.env.DATABASE_PATH || join(root, 'data', botToken ? 'pruvo-telegram.sqlite' : 'pruvo-local.sqlite'),
    botToken,
    botUsername: process.env.BOT_USERNAME || '',
    allowlist: (process.env.TELEGRAM_ALLOWLIST || '').split(',').map(s => s.trim()).filter(Boolean),
    origin,
    production,
    accessMode:process.env.TELEGRAM_ACCESS||'invite',
    tonNetwork: process.env.TON_NETWORK || 'mainnet',
    tonRpcUrl: process.env.TON_RPC_URL || '',
    tonApiKey: process.env.TON_API_KEY || '',
    portalAdminKey:process.env.PORTAL_ADMIN_KEY||'',
    googleClientId:process.env.GOOGLE_CLIENT_ID||'',
    googleClientSecret:process.env.GOOGLE_CLIENT_SECRET||'',
    adsgramBlockId:process.env.ADSGRAM_BLOCK_ID||''
  });
  server.listen(port, host, () => console.log(`PRUVO running at ${origin} (${botToken ? 'Telegram authentication' : 'local sandbox'})`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(async () => {
    await store.close();
    process.exit(0);
  }));
}
