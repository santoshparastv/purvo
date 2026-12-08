import {publicName} from './public-name.js';
import {installSocialTasks,socialStatus} from './social-tasks.js';
import {rewardPolicy} from './reward-policy.js';
import {streakStatus,resolveReferrer,dailyWindowStart} from './growth.js';
import {applyReferralEarnings,referralSummary,qualifyReferral} from './referral-rewards.js';
import { openDatabase } from './database.js';
import {readFile} from 'node:fs/promises';
import {enqueueNotification,installNotificationState} from './notifications.js';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { installAccounts, accountMethods } from './accounts.js';
import { installSpins, spinStatus, spinMethods } from './spins.js';
import { installCommunity, assignMembership, memberBenefits, communityMethods } from './community.js';
import { quest, quests, getQuest } from './content.js';
import { digest, HttpError } from './auth.js';
const DAY = 86400000;
const utcDay = ms => new Date(ms).toISOString().slice(0, 10);
function shuffled(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
export class Store {
  constructor(db, now) {
    this.db = db;
    this.now = now;
  }
  static async open(path, now = Date.now, options = {}) {
    const db = await openDatabase(path, options),
      store = new Store(db, now);
    try {
      if (db.kind === 'sqlite') await store.initialize();
      await installSocialTasks(store);
      await installNotificationState(store);
      return store;
    } catch (error) {
      await db.close();
      throw error;
    }
  }
  async initialize() {
    const version = (await this.db.prepare('PRAGMA user_version').get()).user_version;
    if (version > 16) {
      throw new Error('Database version is newer than this app.');
    }
    await this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, telegram_id TEXT UNIQUE, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('sandbox','telegram')),
        referral_code TEXT UNIQUE NOT NULL, referrer_id TEXT REFERENCES users(id), created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS auth_replays (hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id), event_key TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL, points INTEGER NOT NULL CHECK(points > 0), knowledge INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, id);
      CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger BEGIN SELECT RAISE(ABORT, 'Ledger entries are immutable'); END;
      CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger BEGIN SELECT RAISE(ABORT, 'Ledger entries are immutable'); END;
      CREATE TABLE IF NOT EXISTS attempts (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), quest_id TEXT NOT NULL,
        questions TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, score INTEGER NOT NULL DEFAULT 0,
        deadline INTEGER NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, finished INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS attempts_user ON attempts(user_id, created_at);
      CREATE TABLE IF NOT EXISTS answers (
        attempt_id TEXT NOT NULL REFERENCES attempts(id), position INTEGER NOT NULL, answer INTEGER NOT NULL,
        PRIMARY KEY(attempt_id, position));
      CREATE TABLE IF NOT EXISTS preferences (
        user_id TEXT PRIMARY KEY REFERENCES users(id), display_name TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '',
        avatar TEXT NOT NULL DEFAULT 'initials', theme TEXT NOT NULL DEFAULT 'dark', reduce_motion INTEGER NOT NULL DEFAULT 0,
        hide_balance INTEGER NOT NULL DEFAULT 0, time_zone TEXT NOT NULL DEFAULT 'local', leaderboard INTEGER NOT NULL DEFAULT 1,
        profile_revision INTEGER NOT NULL DEFAULT 0, settings_revision INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS rate_limits(key TEXT PRIMARY KEY,count INTEGER NOT NULL,expires_at INTEGER NOT NULL);
      `);
    await installAccounts(this);
    await installCommunity(this);
    await installSpins(this);
    await this.db.exec(await readFile(new URL('./telegram-schema.sql',import.meta.url),'utf8'));
    await this.db.exec(await readFile(new URL('./notification-schema.sql',import.meta.url),'utf8'));
    await this.tx(async()=>{
      await this.db.exec(await readFile(new URL('./referral-rewards-schema.sql',import.meta.url),'utf8'));
      await this.db.exec(await readFile(new URL('./rewarded-ads-schema.sql',import.meta.url),'utf8'));
      await this.db.exec(await readFile(new URL('./market-schema.sql',import.meta.url),'utf8'));
      await this.db.exec(await readFile(new URL('./growth-schema.sql',import.meta.url),'utf8'));
      await this.db.exec(await readFile(new URL('./reward-policy-schema.sql',import.meta.url),'utf8'));
      await this.db.exec(await readFile(new URL('./partner-schema.sql',import.meta.url),'utf8'));
      await this.db.exec(await readFile(new URL('./partner-google-schema.sql',import.meta.url),'utf8'));
      const commissions=await this.db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='referral_commissions'").get();
      if(commissions.sql.includes('rate_percent IN (1,2,5,10)')){
        await this.db.exec(commissions.sql.replace('referral_commissions','referral_commissions_next').replace('rate_percent IN (1,2,5,10)','rate_percent BETWEEN 1 AND 100'));
        await this.db.exec('INSERT INTO referral_commissions_next SELECT * FROM referral_commissions; DROP TABLE referral_commissions; ALTER TABLE referral_commissions_next RENAME TO referral_commissions; CREATE INDEX referral_commissions_owner ON referral_commissions(referrer_id,created_at);');
      }
      if (version < 16) await this.db.exec('UPDATE preferences SET leaderboard=1 WHERE leaderboard=0 AND settings_revision=0');
      await this.db.exec('PRAGMA user_version=16;');
    });
  }
  tx(fn) {
    return this.db.transaction(fn);
  }
  async consumeRateLimit(key, limit) {
    const now=this.now();
    const row=await this.db.prepare(`INSERT INTO rate_limits(key,count,expires_at) VALUES(?,1,?)
      ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.expires_at<=? THEN 1 ELSE rate_limits.count+1 END,
      expires_at=CASE WHEN rate_limits.expires_at<=? THEN excluded.expires_at ELSE rate_limits.expires_at END
      RETURNING count,expires_at`).get(key,now+60000,now,now);
    if(!this.lastRateCleanup||this.lastRateCleanup<now-60000){this.lastRateCleanup=now;await this.db.prepare('DELETE FROM rate_limits WHERE expires_at<=?').run(now);}
    return {allowed:row.count<=limit,retryAfter:Math.max(1,Math.ceil((row.expires_at-now)/1000))};
  }
  async grant(uid, key, type, points, knowledge = 0) {
    return this.tx(async()=>{
      const inserted=(await this.db.prepare('INSERT OR IGNORE INTO ledger(user_id,event_key,type,points,knowledge,created_at) VALUES(?,?,?,?,?,?)').run(uid,key,type,points,knowledge,this.now())).changes>0;
      if(inserted)await applyReferralEarnings(this,uid,key,type,points);
      return inserted;
    });
  }
  async issueSession(uid) {
    const token = randomBytes(32).toString('base64url');
    await this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(token), uid, this.now() + 7 * DAY);
    return token;
  }
  async createUser(kind, name, telegramId = null, refCode = '') {
    const id = randomUUID();
    const referrer = kind === 'telegram' ? await resolveReferrer(this,refCode) : null;
    await this.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?)').run(id, telegramId, name, kind, randomBytes(8).toString('hex'), referrer?.id || null, this.now());
    await this.identity(id);
    await assignMembership(this, id, kind);
    await this.grant(id, `welcome:${id}`, 'welcome', 2500);
    if(referrer)await enqueueNotification(this,referrer.id,`referral-joined:${id}`,'👋 A new friend joined PRUVO through your link.\n\nYour next referral bonus unlocks when they complete their profile. No reward has been credited yet.');
    return id;
  }
  async sandbox() {
    return await this.tx(async () => {
      const id = await this.createUser('sandbox', 'fren');
      return {
        token: await this.issueSession(id),
        profile: await this.profile(id)
      };
    });
  }
  async telegram(identity) {
    return await this.tx(async () => {
      await this.db.prepare('DELETE FROM auth_replays WHERE expires_at < ?').run(this.now());
      await this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(this.now());
      if (await this.db.prepare('SELECT 1 FROM auth_replays WHERE hash=?').get(identity.replayKey)) throw new HttpError(409, 'Sign-in already used. Reopen the Mini App.');
      await this.db.prepare('INSERT INTO auth_replays VALUES(?,?)').run(identity.replayKey, this.now() + 10 * 60000);
      let user = await this.db.prepare('SELECT * FROM users WHERE telegram_id=?').get(identity.id);
      const pending=await this.db.prepare('SELECT u.referral_code FROM telegram_referral_intents i JOIN users u ON u.id=i.referrer_id WHERE i.telegram_id=? AND i.created_at>=?').get(identity.id,this.now()-7*86400000);
      const refCode=pending?.referral_code||(identity.startParam.startsWith('ref_')?identity.startParam.slice(4):'');
      const uid = user?.id || (await this.createUser('telegram', identity.telegramName||identity.firstName, identity.id, refCode));
      await this.db.prepare('INSERT INTO telegram_names(user_id,username) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username').run(uid,identity.username||null);
      await this.db.prepare('DELETE FROM telegram_referral_intents WHERE telegram_id=?').run(identity.id);
      if (user) await this.db.prepare('UPDATE users SET name=? WHERE id=?').run(identity.telegramName||identity.firstName, uid);
      await this.db.prepare('INSERT OR IGNORE INTO telegram_subscribers(telegram_id,enabled,topic_id,updated_at) VALUES(?,1,NULL,?)').run(identity.id,this.now());
      await qualifyReferral(this,uid);
      return {
        token: await this.issueSession(uid),
        profile: await this.profile(uid)
      };
    });
  }
  async authenticate(token) {
    if (typeof token !== 'string' || token.length > 100) return null;
    return (await this.db.prepare('SELECT user_id FROM sessions WHERE hash=? AND expires_at>?').get(digest(token), this.now()))?.user_id || null;
  }
  async logout(token) {
    if (token) await this.db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(token));
  }
  async profile(uid) {
    const user = await this.db.prepare('SELECT * FROM users WHERE id=?').get(uid);
    if (!user) throw new HttpError(401, 'Sign in to continue.');
    const totals = await this.db.prepare('SELECT COALESCE(SUM(points),0) points, COALESCE(SUM(knowledge),0) knowledge FROM ledger WHERE user_id=?').get(uid);
    const spent=await this.db.prepare("SELECT COALESCE(SUM(cost),0) AS total FROM market_redemptions WHERE user_id=? AND status<>'cancelled'").get(uid);
    totals.points-=spent.total;
    const passed = !!(await this.db.prepare('SELECT 1 FROM ledger WHERE event_key=?').get(`quest:${uid}:${quest.id}`));
    const dailyClaimed = !!(await this.db.prepare("SELECT 1 FROM ledger WHERE user_id=? AND type='daily' AND created_at>=? AND created_at<?").get(uid,dailyWindowStart(this.now()),dailyWindowStart(this.now())+DAY));
    const refs = (await this.db.prepare("SELECT COUNT(*) count FROM ledger WHERE user_id=? AND type='referral'").get(uid)).count;
    const pref = await this.preferences(uid);
    const completedQuestIds = [];
    for (const q of quests) if (await this.db.prepare('SELECT 1 FROM ledger WHERE event_key=?').get(`quest:${uid}:${q.id}`)) completedQuestIds.push(q.id);
    return {
      ...(await this.identity(uid)),
      ...(await memberBenefits(this, uid)),
      firstName: user.name,
      displayName: publicName({...await this.identity(uid),telegramName:user.kind==='telegram'?user.name:null}),
      bio: pref.bio,
      avatar: pref.avatar,
      memberSince: user.created_at,
      profileRevision: pref.profile_revision,
      settingsRevision: pref.settings_revision,
      settings: {
        theme: pref.theme,
        reduceMotion: !!pref.reduce_motion,
        hideBalance: !!pref.hide_balance,
        timeZone: pref.time_zone,
        leaderboard: !!pref.leaderboard
      },
      dailyClaims: (await this.db.prepare("SELECT COUNT(*) n FROM ledger WHERE user_id=? AND type='daily'").get(uid)).n,
      ...(await spinStatus(this, uid)),
      ...(await socialStatus(this,uid)),
      completedQuestIds,
      questCount: quests.length,
      kind: user.kind,
      ...totals,
      passed,
      dailyClaimed,
      rewardRules: await rewardPolicy(this),
      streak: await streakStatus(this,uid),
      referrals: refs,
      referralRewards: await referralSummary(this,uid),
      referralCode: user.referral_code,
      pendingReferrals: (await this.db.prepare('SELECT COUNT(*) count FROM users WHERE referrer_id=?').get(uid)).count - refs,
      nextDailyAt: dailyWindowStart(this.now()) + DAY,
      nextSpinAt: Date.parse(utcDay(this.now())) + DAY,
      serverNow: this.now()
    };
  }
  async preferences(uid) {
    await this.db.prepare('INSERT OR IGNORE INTO preferences(user_id,leaderboard) VALUES(?,1)').run(uid);
    return await this.db.prepare('SELECT * FROM preferences WHERE user_id=?').get(uid);
  }
  async updateProfile(uid, data) {
    if (Object.keys(data).some(k => !['displayName', 'bio', 'avatar', 'revision'].includes(k)) || typeof data.displayName !== 'string' || !data.displayName.trim() || [...data.displayName.trim()].length > 32 || typeof data.bio !== 'string' || [...data.bio].length > 160 || /[\p{Cc}\p{Cf}]/u.test(data.displayName + data.bio) || !['initials', 'spark', 'diamond', 'heart', 'orbit'].includes(data.avatar) || !Number.isSafeInteger(data.revision)) throw new HttpError(400, 'Use a name of 1–32 characters, a bio up to 160 characters and a listed avatar.');
    return await this.tx(async () => {
      const p = await this.preferences(uid);
      if (p.profile_revision !== data.revision) throw new HttpError(409, 'Profile changed in another tab. Reload the editor and try again.');
      await this.db.prepare('UPDATE preferences SET display_name=?,bio=?,avatar=?,profile_revision=profile_revision+1 WHERE user_id=?').run(data.displayName.trim(), data.bio.trim(), data.avatar, uid);
      return {
        profile: await this.profile(uid)
      };
    });
  }
  async updateSettings(uid, data) {
    if (Object.keys(data).some(k => !['theme', 'reduceMotion', 'hideBalance', 'timeZone', 'leaderboard', 'revision'].includes(k)) || !['dark', 'light', 'system'].includes(data.theme) || !['local', 'utc'].includes(data.timeZone) || ['reduceMotion', 'hideBalance', 'leaderboard'].some(k => typeof data[k] !== 'boolean') || !Number.isSafeInteger(data.revision)) throw new HttpError(400, 'Choose valid settings.');
    return await this.tx(async () => {
      const p = await this.preferences(uid);
      if (p.settings_revision !== data.revision) throw new HttpError(409, 'Settings changed in another tab. Reload settings and try again.');
      await this.db.prepare('UPDATE preferences SET theme=?,reduce_motion=?,hide_balance=?,time_zone=?,leaderboard=?,settings_revision=settings_revision+1 WHERE user_id=?').run(data.theme, +data.reduceMotion, +data.hideBalance, data.timeZone, +data.leaderboard, uid);
      return {
        profile: await this.profile(uid)
      };
    });
  }
  async account(uid, token) {
    return {
      sessions: (await this.db.prepare('SELECT hash,expires_at FROM sessions WHERE user_id=? AND expires_at>? ORDER BY expires_at DESC').all(uid, this.now())).map(s => ({
        current: s.hash === digest(token),
        expiresAt: s.expires_at
      }))
    };
  }
  async revokeOthers(uid, token) {
    const removed = (await this.db.prepare('DELETE FROM sessions WHERE user_id=? AND hash<>?').run(uid, digest(token))).changes;
    return {
      removed,
      ...(await this.account(uid, token))
    };
  }
  async exportAccount(uid) {
    return {
      format: 'pruvo-account-v1',
      exportedAt: this.now(),
      profile: await this.profile(uid),
      bugReports: await this.reports(uid),
      inviteAlias: (await this.db.prepare('SELECT alias FROM referral_aliases WHERE user_id=?').get(uid))?.alias||null,
      activity: await this.db.prepare('SELECT last_seen FROM user_activity WHERE user_id=?').get(uid)||null,
      teamPings: await this.db.prepare('SELECT sent_at FROM referral_pings WHERE referrer_id=? OR friend_id=?').all(uid,uid),
      campaignCompletions: await this.db.prepare('SELECT campaign_id,reward,created_at FROM market_completions WHERE user_id=?').all(uid),
      visitDays: await this.db.prepare('SELECT day FROM market_visits WHERE user_id=? ORDER BY day').all(uid),
      redemptions: await this.db.prepare('SELECT id,offer_id,cost,status,delivery,created_at FROM market_redemptions WHERE user_id=? ORDER BY created_at').all(uid),
      rewards: await this.db.prepare('SELECT type,points,knowledge,created_at AS createdAt FROM ledger WHERE user_id=? ORDER BY id').all(uid),
      quizzes: await this.db.prepare('SELECT quest_id AS questId,position AS answered,score,finished,created_at AS createdAt FROM attempts WHERE user_id=? ORDER BY created_at').all(uid)
    };
  }
  async leaderboard(uid, period = 'all', mode = 'points') {
    if (!['all', 'week'].includes(period)) throw new HttpError(400, 'Choose all or week.');
    if(mode!=='points')throw new HttpError(400,'Choose tPRU ranking.');
    const ordering='points DESC';
    const me = await this.db.prepare('SELECT kind FROM users WHERE id=?').get(uid),
      date = new Date(this.now());
    const since = period === 'week' ? Date.parse(utcDay(this.now())) - (date.getUTCDay() + 6) % 7 * DAY : 0;
    const rows = await this.db.prepare(`WITH totals AS (
      SELECT u.id,a.username,t.username AS telegram_username,u.name AS telegram_name,p.avatar,
        COALESCE(SUM(l.points),0) AS points
      FROM users u JOIN preferences p ON p.user_id=u.id JOIN accounts a ON a.user_id=u.id
      LEFT JOIN telegram_names t ON t.user_id=u.id
      LEFT JOIN ledger l ON l.user_id=u.id AND l.created_at>=?
      WHERE u.kind=? AND p.leaderboard=1 AND a.completed_at IS NOT NULL GROUP BY u.id,a.username,t.username,u.name,p.avatar
    ) , ranked AS (
      SELECT *,RANK() OVER(ORDER BY ${ordering}) AS rank,
        ROW_NUMBER() OVER(ORDER BY ${ordering},id) AS position,COUNT(*) OVER() AS total FROM totals
    ) SELECT * FROM ranked WHERE position<=50 OR id=? ORDER BY position`).all(since, me.kind,uid);
    const visible = r => ({
      name: publicName({username:r.username,telegramUsername:r.telegram_username,telegramName:me.kind==='telegram'?r.telegram_name:null}),
      avatar: r.avatar,
      points: r.points,
      rank: r.rank,
      position: r.position,
      isYou: r.id === uid
    });
    return {
      period,
      mode,
      since,
      endsAt: period === 'week' ? since + 7 * DAY : null,
      scope: me.kind,
      total: Number(rows[0]?.total||0),
      entries: rows.filter(r=>r.position<=50).map(visible),
      you: rows.find(r => r.id === uid) ? visible(rows.find(r => r.id === uid)) : null
    };
  }
  async daily(uid) {
    await this.requireOnboarding(uid);
    return await this.tx(async () => {
      const claimTime=this.now(),claimDay=utcDay(dailyWindowStart(claimTime));
      const rules = await rewardPolicy(this);
      const already=await this.db.prepare("SELECT 1 FROM ledger WHERE user_id=? AND type='daily' AND created_at>=? AND created_at<?").get(uid,dailyWindowStart(claimTime),dailyWindowStart(claimTime)+DAY);
      const awarded = !already && await this.grant(uid, `daily:${uid}:${claimDay}`, 'daily', rules.daily);
      const streak=await streakStatus(this,uid,claimTime);
      let streakBonus=0;
      if(awarded&&[7,30].includes(streak.cycleDay)){
        const amount=streak.cycleDay===7?rules.streak7:rules.streak30;
        if(await this.grant(uid,`streak:${uid}:${claimDay}`,'streak',amount))streakBonus=amount;
      }
      return {
        awarded,streakBonus,dailyReward:rules.daily,
        profile: await this.profile(uid)
      };
    });
  }
  async history(uid) {
    return await this.db.prepare(`SELECT type, points, knowledge, created_at AS createdAt FROM (
      SELECT type, points, knowledge, created_at, 0 AS priority, event_key AS entry_key FROM ledger WHERE user_id=?
      UNION ALL SELECT 'redemption', -cost, 0, created_at, 1, id FROM market_redemptions WHERE user_id=?
      UNION ALL SELECT 'refund', cost, 0, updated_at, 2, id FROM market_redemptions WHERE user_id=? AND status='cancelled'
    ) activity ORDER BY created_at DESC, priority DESC, entry_key DESC LIMIT 50`).all(uid,uid,uid);
  }
  async snapshot(a) {
    const qdef = getQuest(a.quest_id);
    const done = !!a.finished;
    const base = {
      id: a.id,
      questId: a.quest_id,
      index: a.position,
      done,
      serverNow: this.now(),
      expiresAt: a.expires_at
    };
    if (done) return {
      ...base,
      reward: (await this.db.prepare("SELECT points FROM ledger WHERE event_key=?").get(`quest:${a.user_id}:${a.quest_id}`))?.points || 0,
      correct: a.score,
      passed: a.position === qdef.count && a.score >= qdef.pass,
      profile: await this.profile(a.user_id)
    };
    const q = JSON.parse(a.questions)[a.position];
    return {
      ...base,
      deadline: a.deadline,
      question: {
        text: q.text,
        options: q.options
      }
    };
  }
  async start(uid, questId = quests[0].id) {
    await this.requireOnboarding(uid);
    const selected = getQuest(questId);
    if (!selected) throw new HttpError(404, 'Quest not found.');
    const quest = selected;
    return await this.tx(async () => {
      if ((await this.profile(uid)).completedQuestIds.includes(quest.id)) throw new HttpError(409, 'You have already earned this quest reward.');
      await this.db.prepare('UPDATE attempts SET finished=1 WHERE user_id=? AND finished=0 AND expires_at<=?').run(uid, this.now());
      const active = await this.db.prepare('SELECT * FROM attempts WHERE user_id=? AND quest_id=? AND finished=0 ORDER BY created_at DESC LIMIT 1').get(uid, quest.id);
      if (active) return await this.snapshot(active);
      const since = Date.parse(utcDay(this.now()));
      if ((await this.db.prepare('SELECT COUNT(*) count FROM attempts WHERE user_id=? AND quest_id=? AND created_at>=?').get(uid, quest.id, since)).count >= quest.attemptsPerDay) throw new HttpError(429, 'Three attempts used today. Try again after 00:00 UTC.');
      const questions = shuffled(quest.questions).slice(0, quest.count).map(q => {
        const options = shuffled(q.options.map((text, i) => ({
          text,
          correct: i === q.correct
        })));
        return {
          text: q.text,
          options: options.map(o => o.text),
          correct: options.findIndex(o => o.correct)
        };
      });
      const id = randomUUID();
      await this.db.prepare('INSERT INTO attempts(id,user_id,quest_id,questions,deadline,expires_at,created_at) VALUES(?,?,?,?,?,?,?)').run(id, uid, quest.id, JSON.stringify(questions), this.now() + quest.seconds * 1000, this.now() + 5 * 60000, this.now());
      return await this.snapshot(await this.db.prepare('SELECT * FROM attempts WHERE id=?').get(id));
    });
  }
  async answer(uid, {
    id,
    index,
    answer
  }) {
    await this.requireOnboarding(uid);
    if (typeof id !== 'string' || id.length > 50 || !Number.isInteger(index) || index < 0 || index >= quest.count || !Number.isInteger(answer) || answer < -1 || answer > 2) throw new HttpError(400, 'Invalid quiz answer.');
    return await this.tx(async () => {
      const a = await this.db.prepare('SELECT * FROM attempts WHERE id=? AND user_id=?').get(id, uid);
      if (!a) throw new HttpError(404, 'Quiz not found.');
      const quest = getQuest(a.quest_id);
      const recorded = await this.db.prepare('SELECT answer FROM answers WHERE attempt_id=? AND position=?').get(id, index);
      if (recorded) {
        if (recorded.answer !== answer) throw new HttpError(409, 'An answer is already recorded for this question.');
        return await this.snapshot(a);
      }
      if (a.finished || a.expires_at <= this.now()) throw new HttpError(409, 'This attempt has ended. Start again.');
      if (index !== a.position) throw new HttpError(409, 'Answer the current question first.');
      const q = JSON.parse(a.questions)[index];
      const score = a.score + Number(this.now() <= a.deadline && answer === q.correct);
      const position = index + 1,
        finished = position === quest.count;
      await this.db.prepare('INSERT INTO answers VALUES(?,?,?)').run(id, index, answer);
      await this.db.prepare('UPDATE attempts SET position=?,score=?,deadline=?,finished=? WHERE id=?').run(position, score, this.now() + quest.seconds * 1000, Number(finished), id);
      if (finished && score >= quest.pass) {
        await this.grant(uid, `quest:${uid}:${quest.id}`, 'quest', (await rewardPolicy(this)).taskRewards[quest.id]);

      }
      return await this.snapshot(await this.db.prepare('SELECT * FROM attempts WHERE id=?').get(id));
    });
  }
  async close() {
    await this.db.close();
  }
}
Object.assign(Store.prototype, accountMethods, communityMethods, spinMethods);
