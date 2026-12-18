import {readFile} from 'node:fs/promises';
import {webhookSecret} from '../src/telegram.js';
import {botBrand} from '../src/bot-brand.js';

const token=process.env.BOT_TOKEN, username=process.env.BOT_USERNAME||'pruvo_app_bot';
const origin=process.env.APP_ORIGIN;
const action=process.argv[2];
if(!token||!['--profile','--webhook','--branding','--commands','--status'].includes(action))throw Error('Set BOT_TOKEN and choose --profile, --webhook, --branding, --commands or --status.');
async function api(method,data){
  try{
    const multipart=data instanceof FormData;
    const response=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:multipart?{}:{'Content-Type':'application/json'},body:multipart?data:JSON.stringify(data||{}),signal:AbortSignal.timeout(20000)});
    const result=await response.json();
    if(!result.ok)throw Error();
    return result.result;
  }catch{throw Error(`Telegram ${method} failed. No credentials or request contents were logged.`);}
}
const bot=await api('getMe');
if(bot.username?.toLowerCase()!==username.toLowerCase())throw Error('BOT_TOKEN does not match BOT_USERNAME.');
if(action==='--branding'){
  for(const [method,data] of [['setMyName',{name:botBrand.name}],['setMyShortDescription',{short_description:botBrand.about}],['setMyDescription',{description:botBrand.description}],['setMyCommands',{commands:botBrand.commands}]]){
    await api(method,data);console.log(JSON.stringify({setting:method,saved:true}));
  }
  console.log(JSON.stringify({about:await api('getMyShortDescription'),description:await api('getMyDescription'),commands:await api('getMyCommands')}));
}
if(action==='--commands'){
  await api('setMyCommands',{commands:botBrand.commands});
  console.log(JSON.stringify({commands:await api('getMyCommands')}));
}
if(action==='--profile'){
  const form=new FormData();
  form.set('photo',JSON.stringify({type:'static',photo:'attach://avatar'}));
  form.set('avatar',new Blob([await readFile(new URL('../public/pruvo-invite-logo.jpg',import.meta.url))],{type:'image/jpeg'}),'pruvo.jpg');
  await api('setMyProfilePhoto',form);
  const photos=await api('getUserProfilePhotos',{user_id:bot.id,limit:1});
  console.log(JSON.stringify({bot:bot.username,profilePhotoConfigured:photos.total_count>0}));
}
if(action==='--webhook'){
  if(!origin?.startsWith('https://')||new URL(origin).origin!==origin)throw Error('APP_ORIGIN must be an HTTPS origin without a trailing slash.');
  const response=await fetch(origin+'/api/health',{signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error('Application health check failed.');
  const current=await api('getWebhookInfo');
  if(current.url && current.url!==origin+'/api/telegram/webhook')throw Error('A different webhook is configured; review it before replacing.');
  await api('setWebhook',{url:origin+'/api/telegram/webhook',secret_token:webhookSecret(token),allowed_updates:['message','poll'],max_connections:10,drop_pending_updates:false});
  await api('setMyCommands',{commands:botBrand.commands});
  await api('setChatMenuButton',{menu_button:{type:'web_app',text:'Open PRUVO',web_app:{url:origin}}});
}
const webhook=await api('getWebhookInfo');
console.log(JSON.stringify({bot:bot.username,mainMiniAppEnabled:!!bot.has_main_web_app,topicsEnabled:!!bot.has_topics_enabled,usersCanCreateTopics:!!bot.allows_users_to_create_topics,webhookConfigured:!!webhook.url,pendingUpdates:webhook.pending_update_count,lastErrorAt:webhook.last_error_date||null}));
