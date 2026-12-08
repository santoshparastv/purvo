import {createHmac, timingSafeEqual, randomUUID} from 'node:crypto';
import {HttpError} from './auth.js';
import {setSubscription,rememberTelegramDelivery} from './notifications.js';
import {botBrand} from './bot-brand.js';
import {rememberReferral} from './referrals.js';

// A separate credential for incoming Telegram requests; never expose the bot token.
export function webhookSecret(botToken) {
  return createHmac('sha256', botToken).update('pruvo:telegram-webhook:v1').digest('base64url');
}
export function verifyWebhook(secret, botToken) {
  if (!botToken || typeof secret !== 'string') throw new HttpError(401, 'Invalid webhook credential.');
  const actual = Buffer.from(secret), expected = Buffer.from(webhookSecret(botToken));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new HttpError(401, 'Invalid webhook credential.');
}

export async function handleTelegramUpdate(update, {store, botToken, botUsername, origin, fetcher = fetch}) {
  if (!Number.isSafeInteger(update.update_id) || update.update_id < 0) throw new HttpError(400, 'Invalid update.');
  const message = update.message;
  if(message?.write_access_allowed&&message.chat?.type==='private'&&Number.isSafeInteger(message.chat.id)&&message.chat.id>0&&message.from?.id===message.chat.id&&!message.from?.is_bot){
    await rememberTelegramDelivery(store,message.chat.id);
    return;
  }
  const command = typeof message?.text === 'string' && /^\/(start|open|privacy|stop|help)(?:@([A-Za-z0-9_]+))?(?:\s|$)/i.exec(message.text);
  if (!command || (command[2] && command[2].toLowerCase() !== botUsername.toLowerCase()) ||
      message.chat?.type !== 'private' || !Number.isSafeInteger(message.chat.id) || message.chat.id <= 0 ||
      message.from?.is_bot || message.from?.id !== message.chat.id) return;

  const id = String(update.update_id), owner = randomUUID(), now = store.now();
  const claimed = await store.tx(async () => {
    await store.db.prepare('DELETE FROM telegram_updates WHERE completed_at > 0 AND completed_at < ?').run(now - 7 * 86400000);
    const existing = await store.db.prepare('SELECT * FROM telegram_updates WHERE update_id=?').get(id);
    if (existing?.completed_at) return false;
    if (existing && existing.retry_at > now) throw new HttpError(503, 'Telegram reply is pending.');
    await store.db.prepare(`INSERT INTO telegram_updates(update_id,owner,retry_at,completed_at) VALUES(?,?,?,0)
      ON CONFLICT(update_id) DO UPDATE SET owner=excluded.owner,retry_at=excluded.retry_at`).run(id, owner, now + 45000);
    return true;
  });
  if (!claimed) return;

  const action=command[1].toLowerCase();
  const parameter=message.text.trim().split(/\s+/)[1]||'';
  if(action==='start')await rememberReferral(store,message.chat.id,parameter);
  const topicId=message.is_topic_message&&Number.isSafeInteger(message.message_thread_id)&&message.message_thread_id>0?message.message_thread_id:null;
  if(action==='start')await rememberTelegramDelivery(store,message.chat.id,topicId);
  if(action==='stop')await setSubscription(store,message.chat.id,false,topicId,'bot-stop');
  const privacy=action==='privacy'||(action==='start'&&parameter==='privacy');
  const text=privacy?'Your privacy matters.\n\nRead how PRUVO uses your information, manages wallet connections and protects your account. The policy opens inside PRUVO.':action==='start'?botBrand.welcome:action==='stop'?'Telegram updates are paused. You can still open PRUVO anytime. Turn updates on in Settings when you’re ready.':action==='help'?'PRUVO is a Mini App. Tap Open PRUVO for tasks, spins, your profile and support. Use /privacy for the policy or /stop to pause updates.':'Your next step starts here. Tap Open PRUVO.';

  const payload = {
    chat_id: message.chat.id,
    text,
    reply_markup: {inline_keyboard: [[{text: privacy?'Privacy & safety':'Open PRUVO', web_app: {url: origin+(privacy?'/?view=privacy':'')}}]]}
  };
  if (message.is_topic_message && Number.isSafeInteger(message.message_thread_id) && message.message_thread_id > 0) payload.message_thread_id = message.message_thread_id;
  let result;
  try {
    const response = await fetcher(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000)
    });
    result = await response.json();
  } catch {
    // An ambiguous timeout may have delivered the message. Keep the lease before retrying.
    throw new HttpError(503, 'Telegram reply temporarily unavailable.');
  }
  if (result.ok !== true && result.error_code !== 403) {
    const retry = Number.isSafeInteger(result.parameters?.retry_after) ? Math.max(1, Math.min(result.parameters.retry_after, 3600)) : 5;
    await store.db.prepare('UPDATE telegram_updates SET retry_at=? WHERE update_id=? AND owner=?').run(store.now() + retry * 1000, id, owner);
    throw new HttpError(503, 'Telegram reply temporarily unavailable.');
  }
  // A blocked bot (403) cannot deliver; acknowledge that update instead of retrying forever.
  await store.db.prepare('UPDATE telegram_updates SET completed_at=? WHERE update_id=? AND owner=?').run(Math.max(1, store.now()), id, owner);
}
