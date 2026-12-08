import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
const epoch = Date.parse('2026-11-17T12:00:00Z');
async function setup(t) {
  let now = epoch;
  const store = await Store.open(':memory:', () => now);
  t.after(async () => await store.close());
  return {
    store,
    nextDay: () => now += 86400000
  };
}
const report = extra => ({
  requestKey: randomUUID(),
  title: 'Example account isolation issue',
  area: 'account',
  severity: 'high',
  steps: 'Use two owned test accounts. Open the profile and compare the expected access with the actual response.',
  impact: 'An account might see information belonging to another test account.',
  acknowledged: true,
  ...extra
});
test('badge allocations enforce the 1000 and 10000 boundaries; test users do not consume Telegram slots', async t => {
  const {
    store
  } = await setup(t);
  await store.sandbox();
  await store.sandbox();
  const first = await store.tx(async () => await store.createUser('telegram', 'Member', '100'));
  assert.equal((await store.profile(first)).memberNumber, 1);
  assert.equal((await store.profile(first)).badgePreview, false);
  for (const [number, expected] of [[999, [true, true]], [1000, [true, true]], [1001, [false, true]], [9999, [false, true]], [10000, [false, true]], [10001, [false, false]]]) {
    await store.db.prepare("UPDATE member_counters SET next_number=? WHERE kind='telegram'").run(number);
    const uid = await store.tx(async () => await store.createUser('telegram', 'Member', String(number)));
    const p = await store.profile(uid);
    assert.equal(p.memberNumber, number);
    assert.deepEqual(p.badges.map(b => b.earned), expected);
    await store.updateProfile(uid, {
      displayName: 'Changed name',
      bio: '',
      avatar: 'initials',
      revision: 0
    });
    assert.deepEqual((await store.profile(uid)).badges, p.badges);
  }
  assert.equal((await store.profile(first)).memberNumber, 1);
});
test('legacy members are backfilled in registration order and allocations survive reopen', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pruvo-badges-'));
  t.after(() => rmSync(dir, {
    recursive: true,
    force: true
  }));
  const file = join(dir, 'test.sqlite');
  let store = await Store.open(file, () => epoch),
    a = await store.sandbox(),
    b = await store.sandbox();
  const uidA = await store.authenticate(a.token),
    uidB = await store.authenticate(b.token);
  await store.db.exec('DROP TABLE memberships; DROP TABLE member_counters; PRAGMA user_version=3;');
  await store.close();
  store = await Store.open(file, () => epoch);
  assert.equal((await store.profile(uidA)).memberNumber, 1);
  assert.equal((await store.profile(uidB)).memberNumber, 2);
  await store.close();
  store = await Store.open(file, () => epoch);
  assert.equal((await store.profile(uidA)).memberNumber, 1);
  const next = await store.sandbox();
  assert.equal(next.profile.memberNumber, 3);
  await store.close();
});
test('private bug reports are idempotent, owner-scoped and available before onboarding', async t => {
  const {
      store
    } = await setup(t),
    a = await store.sandbox(),
    b = await store.sandbox(),
    uid = await store.authenticate(a.token),
    other = await store.authenticate(b.token),
    data = report();
  assert.equal(a.profile.onboarded, false);
  const first = await store.submitReport(uid, data);
  assert.match(first.report.id, /^PRB-[A-F0-9]{16}$/);
  assert.equal(first.created, true);
  assert.equal(first.report.status, 'received');
  assert.equal((await store.submitReport(uid, data)).report.id, first.report.id);
  assert.equal((await store.submitReport(uid, data)).created, false);
  await assert.rejects(async () => await store.submitReport(uid, {
    ...data,
    title: 'A different report title'
  }), {
    status: 409
  });
  assert.equal((await store.reports(uid)).length, 1);
  assert.deepEqual(await store.reports(other), []);
  assert.equal((await store.exportAccount(uid)).bugReports[0].id, first.report.id);
  assert.deepEqual((await store.exportAccount(other)).bugReports, []);
});
test('report input validation rejects status manipulation, oversized details and secrets fields', async t => {
  const {
      store
    } = await setup(t),
    uid = await store.authenticate((await store.sandbox()).token);
  for (const change of [{
    title: 'short'
  }, {
    steps: 'too short'
  }, {
    steps: 'x'.repeat(4001)
  }, {
    impact: ''
  }, {
    severity: 'invented'
  }, {
    area: 'external-wallet'
  }, {
    acknowledged: false
  }, {
    status: 'resolved'
  }, {
    userId: 'other'
  }, {
    privateKey: 'secret'
  }]) await assert.rejects(async () => await store.submitReport(uid, report(change)), {
    status: 400
  });
  assert.equal((await store.reports(uid)).length, 0);
});
test('report rate limits reset daily while retries remain safe and review updates reach only the reporter', async t => {
  const {
      store,
      nextDay
    } = await setup(t),
    uid = await store.authenticate((await store.sandbox()).token),
    data = report(),
    first = await store.submitReport(uid, data);
  for (let i = 0; i < 4; i++) await store.submitReport(uid, report());
  await assert.rejects(async () => await store.submitReport(uid, report()), {
    status: 429
  });
  assert.equal((await store.submitReport(uid, data)).created, false);
  await store.reviewReport(first.report.id, 'reviewing', 'We are checking your reproduction steps.');
  assert.equal((await store.reports(uid)).find(r => r.id === first.report.id).status, 'reviewing');
  await assert.rejects(async () => await store.reviewReport(first.report.id, 'paid', 'A fictional payout'), {
    status: 400
  });
  nextDay();
  assert.equal((await store.submitReport(uid, report())).created, true);
});
