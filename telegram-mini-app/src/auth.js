import {createHmac, createHash, timingSafeEqual} from 'node:crypto';
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const digest = value => createHash('sha256').update(value).digest('hex');
export function validateTelegram(initData, botToken, now = Date.now()) {
  if (!botToken || typeof initData !== 'string' || initData.length > 12000) throw new HttpError(401, 'Invalid Telegram sign-in.');
  const params = new URLSearchParams(initData);
  if ([...params.keys()].some(k => params.getAll(k).length !== 1)) throw new HttpError(401, 'Duplicate sign-in fields.');
  const hash = params.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) throw new HttpError(401, 'Invalid Telegram signature.');
  params.delete('hash');
  const check = [...params.entries()].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,v]) => `${k}=${v}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', key).update(check).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) throw new HttpError(401, 'Telegram signature did not match.');
  const age = Math.floor(now / 1000) - Number(params.get('auth_date'));
  if (!/^\d+$/.test(params.get('auth_date') || '') || age < -30 || age > 300) throw new HttpError(401, 'Telegram sign-in expired. Reopen the Mini App.');
  let user;
  try { user = JSON.parse(params.get('user')); } catch { throw new HttpError(401, 'Invalid Telegram user.'); }
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0 || user.is_bot) throw new HttpError(401, 'Invalid Telegram user.');
  return {...(user.allows_write_to_pm===true?{allowsWrite:true}:{}),id: String(user.id), username: typeof user.username==='string'&&/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(user.username)?user.username.toLowerCase():null, firstName: String(user.first_name || 'fren').slice(0, 80), telegramName: [user.first_name,user.last_name].filter(v=>typeof v==='string'&&v.trim()).map(v=>v.trim()).join(' ').slice(0,100)||'Member', replayKey: hash.toLowerCase(), startParam: params.get('start_param') || ''};
}
