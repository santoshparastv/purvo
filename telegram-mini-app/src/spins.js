import {awardReferralSpinDay} from './referral-rewards.js';
import {startRewardedAd,consumeRewardedAd} from './rewarded-ads.js';
import { randomBytes, randomInt } from 'node:crypto';
import { digest, HttpError } from './auth.js';
import { spinRewards } from './content.js';
const dayOf = now => new Date(now).toISOString().slice(0, 10);
export async function installSpins(store) {
  await store.tx(async () => {
    await store.db.exec(`CREATE TABLE IF NOT EXISTS spin_pending(user_id TEXT NOT NULL REFERENCES users(id),day TEXT NOT NULL,slot INTEGER NOT NULL,points INTEGER NOT NULL,PRIMARY KEY(user_id,day,slot));
      CREATE TABLE IF NOT EXISTS spin_claims(user_id TEXT NOT NULL REFERENCES users(id),day TEXT NOT NULL,slot INTEGER NOT NULL CHECK(slot BETWEEN 1 AND 5),points INTEGER NOT NULL,event_key TEXT NOT NULL UNIQUE,ad_id TEXT,PRIMARY KEY(user_id,day,slot));
      CREATE TABLE IF NOT EXISTS spin_ads(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),session_hash TEXT NOT NULL,day TEXT NOT NULL,slot INTEGER NOT NULL CHECK(slot BETWEEN 2 AND 5),started_at INTEGER NOT NULL,last_at INTEGER NOT NULL,last_position REAL NOT NULL DEFAULT 0,credited_ms INTEGER NOT NULL DEFAULT 0,sequence INTEGER NOT NULL DEFAULT -1,playing INTEGER NOT NULL DEFAULT 0,complete INTEGER NOT NULL DEFAULT 0,used INTEGER NOT NULL DEFAULT 0,expires_at INTEGER NOT NULL,UNIQUE(user_id,day,slot));
      PRAGMA user_version=5;`);
    for (const row of await store.db.prepare("SELECT user_id,event_key,points,created_at FROM ledger WHERE type='spin' AND event_key NOT IN (SELECT event_key FROM spin_claims)").all()) {
      const parts = row.event_key.split(':');
      if (parts.length === 3 && parts[0] === 'spin' && /^\d{4}-\d{2}-\d{2}$/.test(parts[2])) await store.db.prepare('INSERT OR IGNORE INTO spin_claims(user_id,day,slot,points,event_key) VALUES(?,?,1,?,?)').run(row.user_id, parts[2], row.points, row.event_key);
    }
  });
}
export async function spinStatus(store, uid) {
  const day = dayOf(store.now()),
    rows = await store.db.prepare('SELECT slot,points FROM spin_claims WHERE user_id=? AND day=? ORDER BY slot').all(uid, day);
  return {
    pendingSpin: await store.db.prepare('SELECT day,slot,points AS reward FROM spin_pending WHERE user_id=? AND day=? AND slot=?').get(uid,day,rows.length+1) || null,
    spinDay: day,
    spinsToday: rows.length,
    spinsRemaining: 5 - rows.length,
    spinLimit: 5,
    spinClaimed: rows.length === 5,
    spinReward: rows.at(-1)?.points || null,
    spinPointsToday: rows.reduce((s, r) => s + r.points, 0),
    spinAdRequired: rows.length > 0 && rows.length < 5
  };
}
async function session(store, uid, token, id) {
  const row = await store.db.prepare('SELECT * FROM spin_ads WHERE id=? AND user_id=? AND session_hash=?').get(id, uid, digest(token));
  if (!row || row.used || row.day !== dayOf(store.now()) || row.expires_at <= store.now()) throw new HttpError(409, 'This ad session ended. Start a new ad to continue.');
  return row;
}
function drawReward(){
  let roll=randomInt(100);
  for(const item of spinRewards){if(roll<item.chance)return item.points;roll-=item.chance;}
  return spinRewards.at(-1).points;
}
export const spinMethods = {
  async prepareSpin(uid){
    await this.requireOnboarding(uid);
    return this.tx(async()=>{
      const status=await spinStatus(this,uid),slot=status.spinsToday+1;
      if(slot>5)throw new HttpError(409,'You have used all five spins today.');
      if(!status.pendingSpin)await this.db.prepare('INSERT INTO spin_pending(user_id,day,slot,points) VALUES(?,?,?,?)').run(uid,status.spinDay,slot,drawReward());
      return {profile:await this.profile(uid)};
    });
  },
  async spin(uid, data = {}, token = '') {
    await this.requireOnboarding(uid);
    const slot = data.slot ?? 1,
      day = data.day ?? dayOf(this.now());
    if (!Number.isSafeInteger(slot) || slot < 1 || slot > 5) throw new HttpError(409, 'You can spin at most five times per day.');
    if (day !== dayOf(this.now())) throw new HttpError(409, 'A new day has started. Refresh your spins.');
    return await this.tx(async () => {
      const existing = await this.db.prepare('SELECT points FROM spin_claims WHERE user_id=? AND day=? AND slot=?').get(uid, day, slot);
      if (existing) return {
        awarded: false,
        reward: existing.points,
        slot,
        profile: await this.profile(uid)
      };
      const status = await spinStatus(this, uid);
      if (slot !== status.spinsToday + 1) throw new HttpError(409, 'Refresh your spin progress and try again.');
      if (slot > 1) {
        if (typeof data.adId !== 'string') throw new HttpError(403, 'Complete a rewarded ad before this spin.');
        if(this.adsgramBlockId)await consumeRewardedAd(this,uid,token,data.adId,slot);
        else {
        const ad = await session(this, uid, token, data.adId);
        if (ad.slot !== slot || !ad.complete || ad.credited_ms < 30000 || this.now() - ad.started_at < 30000) throw new HttpError(403, 'Finish watching the 30-second ad before spinning.');
        await this.db.prepare('UPDATE spin_ads SET used=1 WHERE id=?').run(ad.id);
        }
      }
      const pending=await this.db.prepare('SELECT points FROM spin_pending WHERE user_id=? AND day=? AND slot=?').get(uid,day,slot);
      const reward=pending?.points ?? drawReward();
      const key = `spin:${uid}:${day}:${slot}`;
      await this.grant(uid, key, 'spin', reward);
      await this.db.prepare('INSERT INTO spin_claims VALUES(?,?,?,?,?,?)').run(uid, day, slot, reward, key, slot > 1 ? data.adId : null);
      if(slot===5)await awardReferralSpinDay(this,uid,day);
      return {
        awarded: true,
        reward,
        slot,
        profile: await this.profile(uid)
      };
    });
  },
  async startSpinAd(uid, token) {
    if(this.adsgramBlockId)return startRewardedAd(this,uid,token);
    await this.requireOnboarding(uid);
    return await this.tx(async () => {
      const status = await spinStatus(this, uid),
        slot = status.spinsToday + 1,
        now = this.now();
      if (slot === 1) throw new HttpError(409, 'Your first spin is free. Spin first.');
      if (slot > 5) throw new HttpError(409, 'You have used all five spins today.');
      const old = await this.db.prepare('SELECT * FROM spin_ads WHERE user_id=? AND day=? AND slot=?').get(uid, status.spinDay, slot);
      if (old?.complete && !old.used && old.session_hash === digest(token) && old.expires_at > now) return {
        id: old.id,
        day: old.day,
        slot,
        complete: true,
        requiredSeconds: 30
      };
      await this.db.prepare('DELETE FROM spin_ads WHERE expires_at<=? OR (user_id=? AND day=? AND slot=?)').run(now, uid, status.spinDay, slot);
      const id = randomBytes(24).toString('base64url');
      await this.db.prepare('INSERT INTO spin_ads(id,user_id,session_hash,day,slot,started_at,last_at,expires_at) VALUES(?,?,?,?,?,?,?,?)').run(id, uid, digest(token), status.spinDay, slot, now, now, now + 10 * 60000);
      return {
        id,
        day: status.spinDay,
        slot,
        complete: false,
        requiredSeconds: 30,
        videoUrl: '/ads/pruvo-promo.mp4',
        advertiser: 'PRUVO',
        kind: 'house-ad'
      };
    });
  },
  async spinAdProgress(uid, token, data) {
    if(this.adsgramBlockId)throw new HttpError(409,'Reopen spins to load a rewarded ad.');
    await this.requireOnboarding(uid);
    if (typeof data.id !== 'string' || !Number.isSafeInteger(data.sequence) || data.sequence < 0 || typeof data.playing !== 'boolean' || typeof data.position !== 'number' || !Number.isFinite(data.position) || data.position < 0 || data.position > 32) throw new HttpError(400, 'Invalid ad playback update.');
    return await this.tx(async () => {
      const row = await session(this, uid, token, data.id),
        now = this.now();
      const result = () => ({
        complete: !!row.complete,
        watchedSeconds: Math.min(30, row.credited_ms / 1000),
        requiredSeconds: 30
      });
      if (row.complete || data.sequence <= row.sequence) return result();
      const delta = data.position - row.last_position,
        elapsed = (now - row.last_at) / 1000;
      if (delta < -.05 || delta > elapsed + .35 || delta > 3.5 || row.playing && delta > 0 && elapsed > 5) throw new HttpError(409, 'Playback was interrupted or skipped. Restart the ad to unlock a spin.');
      row.credited_ms = Math.min(30000, row.credited_ms + (row.playing ? Math.max(0, Math.round(delta * 1000)) : 0));
      row.complete = row.credited_ms >= 30000 && now - row.started_at >= 30000;
      await this.db.prepare('UPDATE spin_ads SET last_at=?,last_position=?,credited_ms=?,sequence=?,playing=?,complete=? WHERE id=?').run(now, data.position, row.credited_ms, data.sequence, +data.playing, +row.complete, row.id);
      return result();
    });
  }
};
