import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {digest,HttpError} from './auth.js';
import {issue} from './partners.js';
const fail=(status,message)=>{throw new HttpError(status,message);};
export class PartnerGoogle {
 constructor(m,{clientId='',clientSecret='',fetcher=fetch}={}){this.m=m;this.clientId=clientId;this.clientSecret=clientSecret;this.fetcher=fetcher;}
 get enabled(){return Boolean(this.clientId&&this.clientSecret);}
 async begin(origin,linkToken){
  if(!this.enabled)fail(503,'Google sign-in is not available yet. Use email and password.');
  let linkSession=null;
  if(linkToken){const a=await this.m.auth(linkToken);if(a?.role!=='brand')fail(401,'Sign in to your partner account first.');linkSession=digest(linkToken);}
  const state=randomBytes(32).toString('base64url'),browser=randomBytes(32).toString('base64url'),verifier=randomBytes(32).toString('base64url');
  await this.m.s.tx(async()=>{await this.m.db.prepare('DELETE FROM partner_oauth_states WHERE expires_at<=?').run(this.m.s.now());await this.m.db.prepare('INSERT INTO partner_oauth_states VALUES(?,?,?,?,?)').run(digest(state),digest(browser),verifier,linkSession,this.m.s.now()+600000);});
  const u=new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.search=new URLSearchParams({client_id:this.clientId,redirect_uri:origin+'/api/portal/google/callback',response_type:'code',scope:'openid email profile',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:'select_account'}).toString();
  return {url:u.href,browser};
 }
 async finish(origin,params,browser){
  if(!this.enabled)fail(503,'Google sign-in is not available.');
  const state=params.get('state');if(!state||state.length>100||!browser||browser.length>100)fail(400,'Google sign-in expired. Please try again.');
  const saved=await this.m.s.tx(async()=>{
   const row=await this.m.db.prepare('SELECT * FROM partner_oauth_states WHERE hash=? AND browser_hash=? AND expires_at>?').get(digest(state),digest(browser),this.m.s.now());
   if(!row)fail(400,'Google sign-in expired. Please try again.');
   const removed=await this.m.db.prepare('DELETE FROM partner_oauth_states WHERE hash=?').run(digest(state));if(!removed.changes)fail(400,'Google sign-in expired. Please try again.');return row;
  });
  if(params.get('error'))fail(400,'Google sign-in was cancelled.');
  const code=params.get('code');if(!code||code.length>4096)fail(400,'Missing Google authorization code.');
  let profile;
  try{
   const exchange=await this.fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:this.clientId,client_secret:this.clientSecret,redirect_uri:origin+'/api/portal/google/callback',grant_type:'authorization_code',code,code_verifier:saved.verifier}).toString(),signal:AbortSignal.timeout(10000)});
   if(!exchange.ok)throw Error();const token=await exchange.json();if(typeof token.access_token!=='string'||!token.access_token)throw Error();
   const info=await this.fetcher('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+token.access_token},signal:AbortSignal.timeout(10000)});if(!info.ok)throw Error();profile=await info.json();
  }catch{fail(502,'Google could not complete sign-in. Please try again.');}
  if(typeof profile.sub!=='string'||!profile.sub||profile.sub.length>255||profile.email_verified!==true||typeof profile.email!=='string'||profile.email.length>254||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email))fail(401,'A Google account with a verified email is required.');
  const address=profile.email.toLowerCase();
  try{return await this.m.s.tx(async()=>{
   const existing=await this.m.db.prepare('SELECT g.brand_id,b.disabled FROM partner_google g JOIN market_brands b ON b.id=g.brand_id WHERE g.subject=?').get(profile.sub);
   let brandId;
   if(saved.link_session_hash){
    const session=await this.m.db.prepare("SELECT s.brand_id,b.disabled FROM market_sessions s JOIN market_brands b ON b.id=s.brand_id WHERE s.hash=? AND s.role='brand' AND s.expires_at>?").get(saved.link_session_hash,this.m.s.now());
    if(!session||session.disabled)fail(401,'Sign in again before linking Google.');
    const account=await this.m.db.prepare('SELECT email FROM partner_accounts WHERE brand_id=?').get(session.brand_id);
    if(!account||account.email!==address)fail(409,'Choose the Google account matching your workspace email.');
    if(existing&&existing.brand_id!==session.brand_id)fail(409,'This Google account is already linked elsewhere.');
    brandId=session.brand_id;
    if(!existing)await this.m.db.prepare('INSERT INTO partner_google VALUES(?,?)').run(profile.sub,brandId);
   }else if(existing){if(existing.disabled)fail(403,'Workspace access is unavailable.');brandId=existing.brand_id;}
   else{
    if(await this.m.db.prepare('SELECT brand_id FROM partner_accounts WHERE email=?').get(address))fail(409,'This email already has a workspace. Sign in with your password, then connect Google from Your project.');
    brandId=randomUUID();const name=(typeof profile.name==='string'?profile.name.trim():'').slice(0,80)||'Partner';
    await this.m.db.prepare('INSERT INTO market_brands(id,name,created_at) VALUES(?,?,?)').run(brandId,name+' workspace',this.m.s.now());
    // Google-only accounts cannot authenticate with a password or recovery key.
    await this.m.db.prepare('INSERT INTO partner_accounts VALUES(?,?,?,?,?,?)').run(brandId,address,'google-only',digest(randomBytes(32).toString('hex')),name,this.m.s.now());
    await this.m.db.prepare('INSERT INTO partner_google VALUES(?,?)').run(profile.sub,brandId);
   }
   await this.m.audit({role:'brand',brand_id:brandId},'google_signin',brandId);
   return issue(this.m,brandId);
  });}catch(e){if(e.code==='23505'||e.code?.startsWith('SQLITE_CONSTRAINT')||/UNIQUE constraint/.test(e.message))fail(409,'An account was created or linked concurrently. Please sign in again.');throw e;}
 }
}
