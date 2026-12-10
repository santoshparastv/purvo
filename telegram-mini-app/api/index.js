import {serveStatic} from '../src/static-assets.js';

let application;
export default async function handler(req,res){
  try{
    if(await serveStatic(req,res))return;
    if(!process.env.DATABASE_URL||!/^postgres(?:ql)?:\/\//.test(process.env.DATABASE_URL))throw Error('Database is not configured.');
    if(!process.env.BOT_TOKEN||!process.env.APP_ORIGIN?.startsWith('https://'))throw Error('Telegram configuration is incomplete.');
    application??=import('../src/server.js').then(({createApp})=>createApp({
      database:process.env.DATABASE_URL,
      botToken:process.env.BOT_TOKEN,
      botUsername:process.env.BOT_USERNAME||'pruvo_app_bot',
      origin:process.env.APP_ORIGIN,
      production:true,sandbox:false,vercel:true,cronSecret:process.env.CRON_SECRET||'',
      accessMode:process.env.TELEGRAM_ACCESS||'invite',
      allowlist:(process.env.TELEGRAM_ALLOWLIST||'').split(',').map(s=>s.trim()).filter(Boolean),
      adsgramBlockId:process.env.ADSGRAM_BLOCK_ID||'',
      portalAdminKey:process.env.PORTAL_ADMIN_KEY||'',
      googleClientId:process.env.GOOGLE_CLIENT_ID||'',
      googleClientSecret:process.env.GOOGLE_CLIENT_SECRET||'',
      tonWithdrawals:true,payoutTreasury:'UQAuJaTlrAjqp5_2_-kBt11aC-UM8YGE-gmTq5fAvpfLsVqk',
      tonNetwork:'mainnet',tonRpcUrl:process.env.TON_RPC_URL||'',tonApiKey:process.env.TON_API_KEY||''
    })).catch(error=>{application=undefined;throw error;});
    const app=await application;
    await app.handler(req,res);
  }catch{
    if(!res.headersSent)res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify({error:'PRUVO is temporarily unavailable. Please try again shortly.'}));
  }
}
