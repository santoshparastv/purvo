import {enqueueNotification} from './notifications.js';
import {notificationName} from './notification-name.js';

import {rewardPolicy,referralTiers,referralBonuses} from './reward-policy.js';
export {referralTiers,referralBonuses};
export const referralRate=(count,tiers=referralTiers)=>tiers.find(t=>Math.max(1,count)>=t.from&&(t.to===null||count<=t.to)).percent;
export const referralBonus=(ordinal,bonuses=referralBonuses)=>bonuses.find(t=>ordinal>=t.from&&(t.to===null||ordinal<=t.to)).points;

export async function referralSummary(store,uid){
  const {tiers,bonuses}=await rewardPolicy(store);
  const {count}=await store.db.prepare('SELECT COUNT(*) AS count FROM referral_qualifications WHERE referrer_id=?').get(uid);
  const totals=await store.db.prepare("SELECT COALESCE(SUM(CASE WHEN type='referral' THEN points ELSE 0 END),0) AS bonus,COALESCE(SUM(CASE WHEN type='referral_share' THEN points ELSE 0 END),0) AS share,COALESCE(SUM(CASE WHEN type='referral_spin_daily' THEN points ELSE 0 END),0) AS spin_bonus FROM ledger WHERE user_id=?").get(uid);
  const remainder=await store.db.prepare('SELECT remainder_hundredths FROM referral_fractional WHERE referrer_id=?').get(uid);
  return {qualified:count,bonusPoints:totals.bonus,sharePoints:totals.share,spinBonusPoints:totals.spin_bonus,totalPoints:totals.bonus+totals.share+totals.spin_bonus,ratePercent:referralRate(count,tiers),nextBonus:referralBonus(count+1,bonuses),nextTier:tiers.find(t=>t.percent>referralRate(count,tiers))||null,remainderHundredths:remainder?.remainder_hundredths||0,tiers,bonuses};
}

// Called within the onboarding, sign-in or earnings transaction.
export async function qualifyReferral(store,uid){
  const {tiers,bonuses}=await rewardPolicy(store);
  const user=await store.db.prepare("SELECT u.referrer_id FROM users u JOIN users r ON r.id=u.referrer_id JOIN accounts a ON a.user_id=u.id WHERE u.id=? AND u.kind='telegram' AND r.kind='telegram' AND u.id<>r.id AND a.completed_at IS NOT NULL").get(uid);
  if(!user)return null;
  const referrer=user.referrer_id;
  if(!await store.db.prepare('SELECT friend_id FROM referral_qualifications WHERE friend_id=?').get(uid)){
    const {count}=await store.db.prepare('SELECT COUNT(*) AS count FROM referral_qualifications WHERE referrer_id=?').get(referrer);
    const bonus=referralBonus(count+1,bonuses);
    await store.db.prepare('INSERT INTO referral_qualifications(friend_id,referrer_id,ordinal,bonus_points,qualified_at) VALUES(?,?,?,?,?)').run(uid,referrer,count+1,bonus,store.now());
    await store.db.prepare("INSERT INTO ledger(user_id,event_key,type,points,knowledge,created_at) VALUES(?,?,'referral',?,0,?)").run(referrer,`referral:${uid}`,bonus,store.now());
    const name=await notificationName(store,uid);
    await enqueueNotification(store,referrer,`referral-qualified:${uid}`,`✅ ${name} joined your team and completed their profile.\n\n+${bonus} tPRU credited. You now earn ${referralRate(count+1,tiers)}% of future task, daily and spin tPRU from your direct friends. Their balance stays unchanged.`);
  }
  return referrer;
}

// Referral credits never generate further referral commissions.
export async function applyReferralEarnings(store,uid,key,type,points){
  if(!['quest','campaign','daily','spin','social'].includes(type))return;
  const referrer=await qualifyReferral(store,uid);
  if(!referrer)return;
  const {tiers}=await rewardPolicy(store);
  if(await store.db.prepare('SELECT 1 FROM referral_commissions WHERE source_event=?').get(key))return;
  const {count}=await store.db.prepare('SELECT COUNT(*) AS count FROM referral_qualifications WHERE referrer_id=?').get(referrer);
  const rate=referralRate(count,tiers);
  const remainder=await store.db.prepare('SELECT remainder_hundredths FROM referral_fractional WHERE referrer_id=?').get(referrer);
  const hundredths=points*rate+(remainder?.remainder_hundredths||0),credit=Math.floor(hundredths/100);
  await store.db.prepare('INSERT INTO referral_fractional(referrer_id,remainder_hundredths) VALUES(?,?) ON CONFLICT(referrer_id) DO UPDATE SET remainder_hundredths=excluded.remainder_hundredths').run(referrer,hundredths%100);
  await store.db.prepare('INSERT INTO referral_commissions(source_event,referrer_id,friend_id,rate_percent,earned_points,commission_points,created_at) VALUES(?,?,?,?,?,?,?)').run(key,referrer,uid,rate,points,credit,store.now());
  if(credit)await store.db.prepare("INSERT INTO ledger(user_id,event_key,type,points,knowledge,created_at) VALUES(?,?,'referral_share',?,0,?)").run(referrer,`share:${key}`,credit,store.now());
}


// Called inside the fifth spin transaction; one credit per direct friend and UTC day.
export async function awardReferralSpinDay(store,uid,day){
  if(day!==new Date(store.now()).toISOString().slice(0,10))return false;
  const count=await store.db.prepare('SELECT COUNT(*) AS n FROM spin_claims WHERE user_id=? AND day=?').get(uid,day);
  if(count.n!==5)return false;
  const referrer=await qualifyReferral(store,uid);
  if(!referrer)return false;
  return store.grant(referrer,`referral-spin-day:${uid}:${day}`,'referral_spin_daily',100);
}
