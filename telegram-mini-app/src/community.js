import { randomBytes } from 'node:crypto';
import { HttpError, digest } from './auth.js';
export async function installCommunity(store) {
  await store.tx(async () => {
    await store.db.exec(`CREATE TABLE IF NOT EXISTS member_counters(kind TEXT PRIMARY KEY,next_number INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS memberships(user_id TEXT PRIMARY KEY REFERENCES users(id),kind TEXT NOT NULL,number INTEGER NOT NULL CHECK(number>0),UNIQUE(kind,number));
      CREATE TABLE IF NOT EXISTS bug_reports(
        id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,payload_hash TEXT NOT NULL,
        title TEXT NOT NULL,area TEXT NOT NULL,severity TEXT NOT NULL,steps TEXT NOT NULL,impact TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'received',response TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
        UNIQUE(user_id,request_key));
      CREATE INDEX IF NOT EXISTS bug_reports_owner ON bug_reports(user_id,created_at);
      PRAGMA user_version=4;`);
    for (const user of await store.db.prepare('SELECT id,kind FROM users ORDER BY created_at,rowid').all()) await assignMembership(store, user.id, user.kind);
  });
}
export async function assignMembership(store, uid, kind) {
  if (await store.db.prepare('SELECT 1 FROM memberships WHERE user_id=?').get(uid)) return;
  await store.db.prepare('INSERT OR IGNORE INTO member_counters VALUES(?,1)').run(kind);
  const number = (await store.db.prepare('UPDATE member_counters SET next_number=next_number+1 WHERE kind=? RETURNING next_number-1 AS n').get(kind)).n;
  await store.db.prepare('INSERT INTO memberships VALUES(?,?,?)').run(uid, kind, number);
}
export async function memberBenefits(store, uid) {
  const member = await store.db.prepare('SELECT number,kind FROM memberships WHERE user_id=?').get(uid);
  return {
    memberNumber: member.number,
    badgePreview: member.kind === 'sandbox',
    badges: [{
      id: 'early-support',
      name: 'Early Support',
      limit: 1000,
      earned: member.number <= 1000
    }, {
      id: 'early-explorer',
      name: 'Early Explorer',
      limit: 10000,
      earned: member.number <= 10000
    }]
  };
}
const statuses = ['received', 'reviewing', 'needs-info', 'resolved', 'duplicate', 'not-eligible'];
const text = (value, min, max) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
export const communityMethods = {
  async reports(uid) {
    return await this.db.prepare('SELECT id,title,area,severity,steps,impact,status,response,created_at AS createdAt,updated_at AS updatedAt FROM bug_reports WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 50').all(uid);
  },
  async submitReport(uid, data) {
    if (Object.keys(data).some(k => !['requestKey', 'title', 'area', 'severity', 'steps', 'impact', 'acknowledged'].includes(k)) || !/^[a-f0-9-]{36}$/i.test(data.requestKey || '') || !text(data.title, 8, 120) || !text(data.steps, 30, 4000) || !text(data.impact, 15, 2000) || !['account', 'tasks', 'wallet', 'privacy', 'other'].includes(data.area) || !['low', 'medium', 'high', 'critical', 'unsure'].includes(data.severity) || data.acknowledged !== true) throw new HttpError(400, 'Complete the report title, area, severity, reproduction steps, impact and reporting acknowledgment.');
    const values = [data.title.trim(), data.area, data.severity, data.steps.trim(), data.impact.trim()],
      hash = digest(JSON.stringify(values));
    return await this.tx(async () => {
      const old = await this.db.prepare('SELECT id,payload_hash FROM bug_reports WHERE user_id=? AND request_key=?').get(uid, data.requestKey);
      if (old) {
        if (old.payload_hash !== hash) throw new HttpError(409, 'This submission was already saved with different details. Start a new report.');
        return {
          report: await this.db.prepare('SELECT id,title,area,severity,steps,impact,status,response,created_at AS createdAt,updated_at AS updatedAt FROM bug_reports WHERE user_id=? AND id=?').get(uid, old.id),
          created: false
        };
      }
      const day = new Date(this.now()).toISOString().slice(0, 10),
        start = Date.parse(day);
      if ((await this.db.prepare('SELECT COUNT(*) n FROM bug_reports WHERE user_id=? AND created_at>=?').get(uid, start)).n >= 5) throw new HttpError(429, 'You can submit up to five reports per UTC day. Please try again tomorrow.');
      const id = 'PRB-' + randomBytes(8).toString('hex').toUpperCase();
      await this.db.prepare('INSERT INTO bug_reports(id,user_id,request_key,payload_hash,title,area,severity,steps,impact,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id, uid, data.requestKey, hash, ...values, this.now(), this.now());
      return {
        report: (await this.reports(uid)).find(r => r.id === id),
        created: true
      };
    });
  },
  // Called only by the local operator CLI; never exposed as an HTTP action.
  async reviewReport(id, status, response) {
    if (!statuses.includes(status) || !text(response, 5, 2000)) throw new HttpError(400, 'Choose a supported status and a 5–2000 character reporter-visible response.');
    if (!(await this.db.prepare('UPDATE bug_reports SET status=?,response=?,updated_at=? WHERE id=?').run(status, response.trim(), this.now(), id)).changes) throw new HttpError(404, 'Report not found.');
    return {
      id,
      status
    };
  }
};
