// Private local triage. No admin endpoints or credentials are exposed in the app.
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Store } from '../src/store.js';
const [action, id, status, notePath] = process.argv.slice(2);
const path = process.env.DATABASE_URL || resolve(process.env.DATABASE_PATH || `data/pruvo-${process.env.BOT_TOKEN ? 'telegram' : 'local'}.sqlite`);
if (!process.env.DATABASE_URL && !existsSync(path)) throw Error('Database not found. Set DATABASE_PATH to the intended existing database.');
const store = await Store.open(path);
try {
  if (action === 'list') console.log(JSON.stringify(await store.db.prepare('SELECT id,title,severity,status,created_at FROM bug_reports ORDER BY created_at DESC LIMIT 100').all(), null, 2));else if (action === 'show' && id) console.log(JSON.stringify((await store.db.prepare('SELECT r.id,r.title,r.area,r.severity,r.steps,r.impact,r.status,r.response,r.created_at,a.public_id FROM bug_reports r JOIN accounts a ON a.user_id=r.user_id WHERE r.id=?').get(id)) || {
    error: 'Report not found'
  }, null, 2));else if (action === 'review' && id && status && notePath) console.log(JSON.stringify(await store.reviewReport(id, status, readFileSync(notePath, 'utf8'))));else {
    console.error('Usage: npm run bounty -- list | show REPORT_ID | review REPORT_ID STATUS response.txt');
    process.exitCode = 1;
  }
} finally {
  await store.close();
}
