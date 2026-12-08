import { createHmac } from 'node:crypto';
export const token = '123456:test-token-only-not-a-real-bot';
export function signedData({
  now = Date.now(),
  id = 42,
  startParam = '',
  name = 'Tester', lastName = ''
} = {}) {
  const p = new URLSearchParams({
    auth_date: String(Math.floor(now / 1000)),
    user: JSON.stringify({
      id,
      first_name: name, last_name: lastName
    }),
    query_id: 'test-' + id + '-' + now
  });
  if (startParam) p.set('start_param', startParam);
  const check = [...p].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  p.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
}
export async function answerKey(store, id) {
  return JSON.parse((await store.db.prepare('SELECT questions FROM attempts WHERE id=?').get(id)).questions);
}
export async function pass(store, uid) {
  await complete(store, uid);
  let data = await store.start(uid);
  const qs = await answerKey(store, data.id);
  for (let i = 0; i < 4; i++) data = await store.answer(uid, {
    id: data.id,
    index: i,
    answer: qs[i].correct
  });
  return data;
}
export async function complete(store, uid, extra = {}) {
  const p = await store.profile(uid);
  if (p.onboarded) return p;
  return (await store.saveIdentity(uid, {
    fullName: 'Test Learner',
    username: 'u' + uid.replaceAll('-', '').slice(0, 15),
    email: 'learner@example.invalid',
    twitter: 'test_learner',
    discord: 'test.learner',
    privacyAcknowledged: true,
    revision: p.accountRevision,
    ...extra
  })).profile;
}
