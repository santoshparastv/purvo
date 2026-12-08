import {randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {digest,HttpError} from './auth.js';
const derive=promisify(scrypt);
const fail=(status,message)=>{throw new HttpError(status,message);};
const text=(v,min,max)=>{if(typeof v!=='string'||v.trim().length<min||v.trim().length>max)fail(400,`Use ${min}–${max} characters.`);return v.trim();};
function email(v){const e=text(v,3,254).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))fail(400,'Enter a valid email address.');return e;}
async function hashPassword(v){if(typeof v!=='string'||v.length<12||v.length>128)fail(400,'Use a password of 12–128 characters.');const salt=randomBytes(16).toString('hex');return salt+':'+(await derive(v,salt,64)).toString('hex');}
async function matches(v,hash){if(typeof v!=='string'||v.length>128)return false;if(hash==='google-only')return false;const [salt,expected]=hash.split(':');const actual=await derive(v,salt,64);return timingSafeEqual(actual,Buffer.from(expected,'hex'));}
const dummy='00000000000000000000000000000000:'+ '00'.repeat(64);
export async function issue(m,id){const token=randomBytes(32).toString('base64url');await m.db.prepare('INSERT INTO market_sessions VALUES(?,?,?,?,?)').run(digest(token),'brand',id,null,m.s.now()+86400000);return token;}
export async function signup(m,d){
 const address=email(d.email),name=text(d.name,2,80),password=await hashPassword(d.password),recovery=randomBytes(32).toString('base64url');
 try{return await m.s.tx(async()=>{
  const id=randomUUID();await m.db.prepare('INSERT INTO market_brands(id,name,created_at) VALUES(?,?,?)').run(id,name+' workspace',m.s.now());
  await m.db.prepare('INSERT INTO partner_accounts VALUES(?,?,?,?,?,?)').run(id,address,password,digest(recovery),name,m.s.now());
  return {token:await issue(m,id),recovery};
 });}catch(e){if(e.code==='23505'||/UNIQUE constraint failed: partner_accounts.email/.test(e.message))fail(409,'An account already exists. Sign in or recover your account.');throw e;}
}
export async function signin(m,d){
 const address=email(d.email),a=await m.db.prepare('SELECT a.*,b.disabled FROM partner_accounts a JOIN market_brands b ON b.id=a.brand_id WHERE a.email=?').get(address);
 const valid=await matches(d.password,a?.password_hash||dummy);if(!a||!valid||a.disabled)fail(401,'Email or password is incorrect, or access is unavailable.');
 return m.s.tx(()=>issue(m,a.brand_id));
}
export async function recover(m,d){
 const address=email(d.email);if(typeof d.recovery!=='string'||d.recovery.length>100)fail(401,'Recovery details are invalid.');
 const password=await hashPassword(d.password),next=randomBytes(32).toString('base64url');
 return m.s.tx(async()=>{
  const a=await m.db.prepare('SELECT a.brand_id FROM partner_accounts a JOIN market_brands b ON b.id=a.brand_id WHERE a.email=? AND a.recovery_hash=? AND b.disabled=0').get(address,digest(d.recovery));
  if(!a)fail(401,'Recovery details are invalid.');
  const changed=await m.db.prepare('UPDATE partner_accounts SET password_hash=?,recovery_hash=? WHERE brand_id=? AND recovery_hash=?').run(password,digest(next),a.brand_id,digest(d.recovery));
  if(!changed.changes)fail(401,'Recovery details are invalid.');
  await m.db.prepare('DELETE FROM market_sessions WHERE brand_id=?').run(a.brand_id);
  return {token:await issue(m,a.brand_id),recovery:next};
 });
}
export async function project(m,a,d){
 if(a.role!=='brand')fail(403,'Brand access required.');
 const name=text(d.name,2,80),category=text(d.category,2,60),description=text(d.description,40,1500),goal=text(d.goal,10,500);let website;
 try{website=new URL(d.website);if(website.protocol!=='https:'||website.username||website.password)throw Error();}catch{fail(400,'Enter an HTTPS project website.');}
 if(website.href.length>500)fail(400,'Project website is too long.');
 return m.s.tx(async()=>{await m.db.prepare('UPDATE market_brands SET name=? WHERE id=?').run(name,a.brand_id);await m.db.prepare('INSERT INTO partner_projects VALUES(?,?,?,?,?,?) ON CONFLICT(brand_id) DO UPDATE SET website=excluded.website,category=excluded.category,description=excluded.description,goal=excluded.goal,updated_at=excluded.updated_at').run(a.brand_id,website.href,category,description,goal,m.s.now());await m.audit(a,'project_updated',a.brand_id);return {ok:true};});
}
