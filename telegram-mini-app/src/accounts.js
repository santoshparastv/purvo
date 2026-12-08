import {qualifyReferral} from './referral-rewards.js';
import { randomBytes } from 'node:crypto';
import { HttpError } from './auth.js';
const bad = message => {
  throw new HttpError(400, message);
};
const plain = (v, max) => typeof v === 'string' && [...v.trim()].length <= max && !/[\p{Cc}\p{Cf}]/u.test(v);
export const normalizeUsername=value=>typeof value==='string'?value.trim().replace(/^@/,'').toLowerCase():'';
export const validUsername=value=>/^[a-z][a-z0-9_]{3,31}$/.test(value)&&!['admin','administrator','support','pruvo','official','moderator','system','security','help','wallet'].includes(value);
export async function installAccounts(store) {
  await store.db.exec(`CREATE TABLE IF NOT EXISTS accounts(
    user_id TEXT PRIMARY KEY REFERENCES users(id),public_id TEXT NOT NULL UNIQUE,username TEXT UNIQUE COLLATE NOCASE,
    full_name TEXT NOT NULL DEFAULT '',email TEXT NOT NULL DEFAULT '',twitter TEXT NOT NULL DEFAULT '',discord TEXT NOT NULL DEFAULT '',
    completed_at INTEGER,privacy_ack_at INTEGER,revision INTEGER NOT NULL DEFAULT 0);
    `);
  await store.db.exec('CREATE TABLE IF NOT EXISTS telegram_names(user_id TEXT PRIMARY KEY REFERENCES users(id),username TEXT)');
  for (const u of await store.db.prepare('SELECT id FROM users').all()) await ensureIdentity(store, u.id);
}
async function ensureIdentity(store, uid) {
  let row = await store.db.prepare('SELECT * FROM accounts WHERE user_id=?').get(uid);
  if (!row) {
    await store.db.prepare('INSERT INTO accounts(user_id,public_id) VALUES(?,?)').run(uid, 'PRV-' + randomBytes(8).toString('hex').toUpperCase());
    row = await store.db.prepare('SELECT * FROM accounts WHERE user_id=?').get(uid);
  }
  return row;
}
export const accountMethods = {
  async usernameAvailability(uid,value){
    const username=normalizeUsername(value);
    if(!validUsername(username))return {username,available:false,message:'Use 4–32 letters, numbers or underscores, starting with a letter. Reserved names are unavailable.'};
    const owner=await this.db.prepare('SELECT user_id FROM accounts WHERE username=? COLLATE NOCASE').get(username);
    const alias=await this.db.prepare('SELECT user_id FROM referral_aliases WHERE alias=?').get(username);
    const available=(!owner||owner.user_id===uid)&&(!alias||alias.user_id===uid);
    return {username,available,message:available?'Username available.':'Username taken. Choose another.'};
  },
  async identity(uid) {
    const a = await ensureIdentity(this, uid);
    return {
      userId: a.public_id,
      username: a.username,
      telegramUsername: (await this.db.prepare('SELECT username FROM telegram_names WHERE user_id=?').get(uid))?.username||null,
      fullName: a.full_name,
      email: a.email,
      twitter: a.twitter,
      discord: a.discord,
      onboarded: !!a.completed_at,
      accountRevision: a.revision,
      emailVerified: false
    };
  },
  async requireOnboarding(uid) {
    if (!(await ensureIdentity(this, uid)).completed_at) throw new HttpError(403, 'Complete your profile to unlock tasks.');
  },
  async saveIdentity(uid, data) {
    if (Object.keys(data).some(k => !['fullName', 'username', 'email', 'twitter', 'discord', 'privacyAcknowledged', 'revision'].includes(k))) bad('Unexpected profile field.');
    const fullName = data.fullName === undefined ? '' : data.fullName;
    if (!plain(fullName, 100)) bad('Enter a valid name, up to 100 characters.');
    const requestedUsername=data.username===undefined||!String(data.username).trim()?null:normalizeUsername(data.username);
    if(requestedUsername!==null&&!validUsername(requestedUsername))bad('Choose a username of 4–32 letters, numbers or underscores, starting with a letter. Reserved names are unavailable.');
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,63}$/i.test(email) || /[\p{Cc}\p{Cf}]/u.test(email)) bad('Enter a valid email address.');
    const twitter = typeof data.twitter === 'string' ? data.twitter.trim().replace(/^@/, '') : '';
    if (!/^[A-Za-z0-9_]{1,15}$/.test(twitter)) bad('Enter your X handle without a link.');
    const discord = typeof data.discord === 'string' ? data.discord.trim().toLowerCase() : '';
    if (data.discord!==undefined&&(!/^[a-z0-9_.]{2,32}$/.test(discord) || discord.includes('..'))) bad('Enter your Discord username using letters, numbers, periods or underscores.');
    if (data.privacyAcknowledged !== true || !Number.isSafeInteger(data.revision)) bad('Acknowledge how your profile information is used.');
    return await this.tx(async () => {
      const a = await ensureIdentity(this, uid);
      let username=requestedUsername||a.username;
      if(!username){const tg=await this.db.prepare('SELECT username FROM telegram_names WHERE user_id=?').get(uid);if(tg?.username&&validUsername(tg.username))username=tg.username;}
      if(!username){
        do{username='user_'+randomBytes(8).toString('hex');}
        while((await this.db.prepare('SELECT 1 FROM accounts WHERE username=? COLLATE NOCASE').get(username))||(await this.db.prepare('SELECT 1 FROM referral_aliases WHERE alias=?').get(username)));
      }
      if (a.revision !== data.revision) throw new HttpError(409, 'Your account details changed. Reload and try again.');
      const taken = await this.db.prepare('SELECT user_id FROM accounts WHERE username=? COLLATE NOCASE').get(username);
      const alias=await this.db.prepare('SELECT user_id FROM referral_aliases WHERE alias=?').get(username);
      if ((taken && taken.user_id !== uid)||(alias&&alias.user_id!==uid)) throw new HttpError(409, 'That username is already taken. Choose another.');
      await this.db.prepare('UPDATE accounts SET username=?,full_name=?,email=?,twitter=?,discord=?,completed_at=COALESCE(completed_at,?),privacy_ack_at=?,revision=revision+1 WHERE user_id=?').run(username, fullName.trim(), email, twitter, data.discord===undefined?a.discord:discord, this.now(), this.now(), uid);
      await this.db.prepare('INSERT OR IGNORE INTO referral_aliases(user_id,alias) VALUES(?,?)').run(uid,username);
      await this.preferences(uid);
      await this.db.prepare('UPDATE preferences SET display_name=?,profile_revision=profile_revision+1 WHERE user_id=?').run(username, uid);
      await qualifyReferral(this,uid);
      return {
        profile: await this.profile(uid)
      };
    });
  }
};
