import {resolveReferrer} from './growth.js';
import {randomUUID} from 'node:crypto';
import {HttpError} from './auth.js';

export async function rememberReferral(store,telegramId,parameter){
  if(typeof parameter!=='string'||!parameter.startsWith('ref_'))return;
  await store.tx(async()=>{
    await store.db.prepare('DELETE FROM telegram_referral_intents WHERE created_at < ?').run(store.now()-7*86400000);
    if(await store.db.prepare('SELECT id FROM users WHERE telegram_id=?').get(String(telegramId)))return;
    const referrer=await resolveReferrer(store,parameter.slice(4));
    if(!referrer||referrer.telegram_id===String(telegramId))return;
    await store.db.prepare('INSERT OR IGNORE INTO telegram_referral_intents(telegram_id,referrer_id,created_at) VALUES(?,?,?)').run(String(telegramId),referrer.id,store.now());
  });
}
export function createReferralService({store,botToken,botUsername,origin,fetcher=fetch}){
  async function telegram(method,data){
    try{
      const response=await fetcher(`https://api.telegram.org/bot${botToken}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data||{}),signal:AbortSignal.timeout(3500)});
      const value=await response.json();if(!value.ok)throw Error();return value.result;
    }catch{throw new HttpError(503,'Telegram sharing is temporarily unavailable. Please use Copy invite link.');}
  }
  async function invite(uid){
    await store.requireOnboarding(uid);
    const user=await store.db.prepare('SELECT * FROM users WHERE id=?').get(uid);
    if(user.kind!=='telegram'||!botToken||!botUsername)throw new HttpError(403,'Invite links unlock in Telegram.');
    const alias=await store.db.prepare('SELECT alias FROM referral_aliases WHERE user_id=?').get(uid);
    if(!alias)throw new HttpError(409,'Complete your username before sharing.');
    const link=`https://t.me/${botUsername}/pruvo_app?startapp=ref_u_${alias.alias}`;
    const text="🚀 You’re early. Let’s make it count.\n\nI’m building my team on PRUVO—and I want you in.\n\n⚡ Earn tPRU\n🔥 Build your streak\n🏆 Make your move up the leaderboard\n\nI’ve already started. Think you can catch me?\n\nJoin my team 👇";
    return {link,text,telegramId:Number(user.telegram_id)};
  }
  return {
    invite:async uid=>{const {link,text}=await invite(uid);return {link,text};},
    prepare:async uid=>{
      const {link,text,telegramId}=await invite(uid);
      const prepared=await telegram('savePreparedInlineMessage',{user_id:telegramId,allow_user_chats:true,allow_group_chats:true,allow_channel_chats:true,result:{type:'photo',id:randomUUID(),photo_url:new URL('/pruvo-invite-logo.jpg',origin).href,thumbnail_url:new URL('/pruvo-invite-logo.jpg',origin).href,title:'Join my PRUVO team',description:'Earn tPRU. Build your streak. Climb the leaderboard.',caption:text+'\n'+link,reply_markup:{inline_keyboard:[[{text:'Open PRUVO',url:link}]]}}});
      return {id:prepared.id,expiresAt:prepared.expiration_date,link,text};
    }
  };
}
