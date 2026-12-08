import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTelegram } from '../src/auth.js';
import { signedData, token } from './helpers.js';
const now = 1794927600000;
test('valid signed Telegram identity preserves signed referral attribution', () => {
  const u = validateTelegram(signedData({
    now,
    startParam: 'ref_1234567890abcdef',
    name: '<script>name</script>'
  }), token, now);
  assert.equal(u.id, '42');
  assert.equal(u.startParam, 'ref_1234567890abcdef');
});
test('tampered identity and forged signatures are rejected', () => {
  const p = new URLSearchParams(signedData({
    now
  }));
  p.set('user', JSON.stringify({
    id: 99,
    first_name: 'Attacker'
  }));
  assert.throws(() => validateTelegram(p.toString(), token, now), {
    status: 401
  });
  p.set('hash', '0'.repeat(64));
  assert.throws(() => validateTelegram(p.toString(), token, now), {
    status: 401
  });
});
test('expired, future and duplicated auth fields are rejected', () => {
  for (const timestamp of [now - 301000, now + 31000]) assert.throws(() => validateTelegram(signedData({
    now: timestamp
  }), token, now), {
    status: 401
  });
  assert.throws(() => validateTelegram(signedData({
    now
  }) + '&auth_date=1', token, now), {
    status: 401
  });
});
test('invalid or oversized payloads and unsafe account identifiers are rejected', () => {
  for (const data of [null, 'x'.repeat(12001), 'hash=bad', signedData({
    now,
    id: -1
  }), signedData({
    now,
    id: 1.5
  })]) assert.throws(() => validateTelegram(data, token, now), {
    status: 401
  });
});
