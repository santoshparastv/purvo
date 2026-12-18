import {rememberSent} from './telegram-expiry.js';
import {markDeliveryUnavailable} from './notifications.js';
import {HttpError} from './auth.js';

// Bounded raster uploads only; never fetch an admin-supplied URL.
function photoInput(photo){
 if(photo==null)return null;
 if(typeof photo!=='string'||photo.length>2800000)throw new HttpError(400,'Choose a JPG or PNG image up to 2 MB.');
 const match=/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/.exec(photo);
 if(!match)throw new HttpError(400,'Choose a JPG or PNG image.');
 const bytes=Buffer.from(match[2],'base64');
 if(bytes.length>2*1024*1024||bytes.toString('base64')!==match[2])throw new HttpError(400,'Image must be a valid file up to 2 MB.');
 let width=0,height=0;
 if(match[1]==='image/png'&&bytes.length>=33&&bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&bytes.toString('ascii',12,16)==='IHDR'){
 width=bytes.readUInt32BE(16);height=bytes.readUInt32BE(20);
 }else if(match[1]==='image/jpeg'&&bytes[0]===255&&bytes[1]===216){
 let i=2;
 while(i+4<=bytes.length){
 if(bytes[i++]!==255)break;while(bytes[i]===255)i++;const marker=bytes[i++];
 if(marker===217||marker===218)break;if(marker===1||(marker>=208&&marker<=215))continue;
 if(i+2>bytes.length)break;const length=bytes.readUInt16BE(i);if(length<2||i+length>bytes.length)break;
 if([192,193,194].includes(marker)&&length>=8){height=bytes.readUInt16BE(i+3);width=bytes.readUInt16BE(i+5);break;}i+=length;
 }
 }
 if(!width||!height||width+height>10000||Math.max(width/height,height/width)>20)throw new HttpError(400,'Invalid image or unsupported dimensions. Use a standard JPG or PNG (width + height up to 10,000 pixels; aspect ratio up to 20:1).');
 return {data:photo,mime:match[1]};
}

// Include saved Mini App identities whose delivery permission has not yet been recorded.
const recipients=`SELECT telegram_id FROM (SELECT telegram_id FROM telegram_subscribers WHERE enabled=1 UNION SELECT u.telegram_id FROM users u WHERE u.kind='telegram' AND u.telegram_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM telegram_subscribers s WHERE s.telegram_id=u.telegram_id)) audience WHERE NOT EXISTS (SELECT 1 FROM telegram_delivery_state ds WHERE ds.telegram_id=audience.telegram_id AND ds.blocked=1)`;
const admin=actor=>{if(actor?.role!=='admin')throw new HttpError(403,'Admin access required.');};
export class Broadcasts {
 constructor(store,market,options){this.store=store;this.db=store.db;this.market=market;this.options=options;}
 async initialize(){await this.db.exec(`
 CREATE TABLE IF NOT EXISTS admin_broadcasts(id TEXT PRIMARY KEY,body TEXT NOT NULL,created_at BIGINT NOT NULL);
 CREATE TABLE IF NOT EXISTS broadcast_photos(broadcast_id TEXT PRIMARY KEY REFERENCES admin_broadcasts(id),data TEXT NOT NULL,mime TEXT NOT NULL,file_id TEXT);
 CREATE TABLE IF NOT EXISTS broadcast_deliveries(
 broadcast_id TEXT NOT NULL REFERENCES admin_broadcasts(id),telegram_id TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending',attempts BIGINT NOT NULL DEFAULT 0,retry_at BIGINT NOT NULL,
 PRIMARY KEY(broadcast_id,telegram_id));
 CREATE TABLE IF NOT EXISTS broadcast_errors(broadcast_id TEXT NOT NULL,telegram_id TEXT NOT NULL,code TEXT NOT NULL,reason TEXT NOT NULL,PRIMARY KEY(broadcast_id,telegram_id));
 CREATE TABLE IF NOT EXISTS broadcast_retries(request_key TEXT PRIMARY KEY,broadcast_id TEXT NOT NULL,created_at BIGINT NOT NULL);
 CREATE TABLE IF NOT EXISTS broadcast_worker(id INTEGER PRIMARY KEY,next_at BIGINT NOT NULL);
 CREATE INDEX IF NOT EXISTS broadcast_due ON broadcast_deliveries(status,retry_at);`);}
 async report(actor){admin(actor);
 const eligible=(await this.db.prepare(`SELECT COUNT(*) AS n FROM (${recipients}) audience`).get()).n;
 const unknown=(await this.db.prepare(`SELECT COUNT(*) AS n FROM users u WHERE u.kind='telegram' AND u.telegram_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM telegram_subscribers s WHERE s.telegram_id=u.telegram_id)`).get()).n;
 const unavailable=(await this.db.prepare('SELECT COUNT(*) AS n FROM telegram_subscribers s WHERE s.enabled=0 OR EXISTS(SELECT 1 FROM telegram_delivery_state ds WHERE ds.telegram_id=s.telegram_id AND ds.blocked=1)').get()).n;
 const history=await this.db.prepare(`SELECT b.id,b.body,b.created_at,
 EXISTS(SELECT 1 FROM broadcast_photos p WHERE p.broadcast_id=b.id) AS has_photo,
 COUNT(d.telegram_id) AS total,
 COALESCE(SUM(CASE WHEN d.status='sent' THEN 1 ELSE 0 END),0) AS sent,
 COALESCE(SUM(CASE WHEN d.status='pending' THEN 1 ELSE 0 END),0) AS pending,
 COALESCE(SUM(CASE WHEN d.status='failed' THEN 1 ELSE 0 END),0) AS failed,
 COALESCE(SUM(CASE WHEN d.status='skipped' THEN 1 ELSE 0 END),0) AS skipped
 FROM admin_broadcasts b LEFT JOIN broadcast_deliveries d ON b.id=d.broadcast_id
 GROUP BY b.id,b.body,b.created_at ORDER BY b.created_at DESC LIMIT 30`).all();
 for(const b of history)b.errors=await this.db.prepare(`SELECT COALESCE(e.code,'unknown') AS code,COALESCE(e.reason,'Error detail was not recorded by the earlier version.') AS reason,COUNT(*) AS count FROM broadcast_deliveries d LEFT JOIN broadcast_errors e ON e.broadcast_id=d.broadcast_id AND e.telegram_id=d.telegram_id WHERE d.broadcast_id=? AND d.status IN ('failed','skipped') GROUP BY e.code,e.reason`).all(b.id);
 return {enabled:!!this.options.botToken,eligible,unknown,unavailable,history};
 }
 async create(actor,data){admin(actor);
 if(!this.options.botToken)throw new HttpError(409,'Telegram bot is not configured.');
 const photo=photoInput(data.photo);
 if(typeof data.message!=='string'||(!photo&&!data.message.trim())||data.message.trim().length>(photo?1024:4000))throw new HttpError(400,photo?'Photo captions must be at most 1,024 characters.':'Enter a message between 1 and 4,000 characters.');
 if(typeof data.requestKey!=='string'||!/^[a-zA-Z0-9-]{16,80}$/.test(data.requestKey))throw new HttpError(400,'Invalid request identifier.');
 const message=data.message.trim();
 return this.store.tx(async()=>{
 const previous=await this.db.prepare('SELECT body FROM admin_broadcasts WHERE id=?').get(data.requestKey);
 if(previous){const oldPhoto=await this.db.prepare('SELECT data FROM broadcast_photos WHERE broadcast_id=?').get(data.requestKey);if(previous.body!==message||(oldPhoto?.data||null)!==(photo?.data||null))throw new HttpError(409,'This request already contains a different message.');return {id:data.requestKey};}
 const count=(await this.db.prepare(`SELECT COUNT(*) AS n FROM (${recipients}) audience`).get()).n;
 if(!count)throw new HttpError(409,'No Telegram recipients are available.');
 await this.db.prepare('INSERT INTO admin_broadcasts(id,body,created_at) VALUES(?,?,?)').run(data.requestKey,message,this.store.now());
 if(photo)await this.db.prepare('INSERT INTO broadcast_photos(broadcast_id,data,mime) VALUES(?,?,?)').run(data.requestKey,photo.data,photo.mime);
 await this.db.prepare(`INSERT INTO broadcast_deliveries(broadcast_id,telegram_id,retry_at)
 SELECT ?,telegram_id,? FROM (${recipients}) audience`).run(data.requestKey,this.store.now());
 await this.market.audit(actor,'broadcast_queued',data.requestKey);
 return {id:data.requestKey};
 });
 }
 async extend(actor,data){admin(actor);
 if(typeof data.id!=='string'||data.id.length>80)throw new HttpError(400,'Choose a broadcast.');
 return this.store.tx(async()=>{
 const existing=await this.db.prepare('SELECT id FROM admin_broadcasts WHERE id=?').get(data.id);
 if(!existing)throw new HttpError(404,'Broadcast not found.');
 // Existing sent, pending, failed and skipped rows are never reset or duplicated.
 const result=await this.db.prepare(`INSERT OR IGNORE INTO broadcast_deliveries(broadcast_id,telegram_id,retry_at)
 SELECT ?,telegram_id,? FROM (${recipients}) audience`).run(data.id,this.store.now());
 await this.market.audit(actor,'broadcast_remaining_added',data.id);
 return {added:result.changes};
 });
 }
 async retry(actor,data){admin(actor);
 if(typeof data.id!=='string'||data.id.length>80||typeof data.requestKey!=='string'||!/^[a-zA-Z0-9-]{16,80}$/.test(data.requestKey))throw new HttpError(400,'Invalid retry request.');
 return this.store.tx(async()=>{
 if(!await this.db.prepare('SELECT id FROM admin_broadcasts WHERE id=?').get(data.id))throw new HttpError(404,'Broadcast not found.');
 const prior=await this.db.prepare('SELECT broadcast_id FROM broadcast_retries WHERE request_key=?').get(data.requestKey);
 if(prior){if(prior.broadcast_id!==data.id)throw new HttpError(409,'Retry request belongs to another broadcast.');return {queued:0};}
 await this.db.prepare('INSERT INTO broadcast_retries VALUES(?,?,?)').run(data.requestKey,data.id,this.store.now());
 const result=await this.db.prepare(`UPDATE broadcast_deliveries SET status='pending',attempts=0,retry_at=? WHERE broadcast_id=? AND status IN ('failed','skipped') AND NOT EXISTS (SELECT 1 FROM telegram_subscribers s WHERE s.telegram_id=broadcast_deliveries.telegram_id AND s.enabled=0)`).run(this.store.now(),data.id);
 await this.market.audit(actor,'broadcast_retry_failed',data.id);
 return {queued:result.changes};
 });
 }
 async process(actor){admin(actor);
 const {botToken,origin,fetcher=fetch}=this.options;
 if(!botToken)throw new HttpError(409,'Telegram bot is not configured.');
 // One global batch per 15 seconds, including across multiple admin tabs.
 const leased=await this.store.tx(async()=>{const row=await this.db.prepare('SELECT next_at FROM broadcast_worker WHERE id=1').get();if(row&&row.next_at>this.store.now())return false;await this.db.prepare('INSERT INTO broadcast_worker(id,next_at) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET next_at=excluded.next_at').run(this.store.now()+15000);return true;});
 if(!leased)return this.report(actor);
 const deadline=Date.now()+8000;
 for(let i=0;i<20&&Date.now()<deadline;i++){
 const item=await this.store.tx(async()=>{
 await this.db.prepare("UPDATE broadcast_deliveries SET status='failed' WHERE status='pending' AND attempts>=5 AND retry_at<=?").run(this.store.now());
 const row=await this.db.prepare(`SELECT d.*,b.body,s.enabled,s.topic_id,(SELECT blocked FROM telegram_delivery_state ds WHERE ds.telegram_id=d.telegram_id) AS delivery_blocked FROM broadcast_deliveries d
 JOIN admin_broadcasts b ON b.id=d.broadcast_id LEFT JOIN telegram_subscribers s ON s.telegram_id=d.telegram_id
 WHERE d.status='pending' AND d.attempts<5 AND d.retry_at<=? ORDER BY b.created_at,d.telegram_id LIMIT 1`).get(this.store.now());
 if(!row)return null;
 await this.db.prepare('UPDATE broadcast_deliveries SET attempts=attempts+1,retry_at=? WHERE broadcast_id=? AND telegram_id=?').run(this.store.now()+60000,row.broadcast_id,row.telegram_id);
 return row;
 });
 if(!item)break;
 const update=async(status,retryAt=this.store.now())=>this.db.prepare('UPDATE broadcast_deliveries SET status=?,retry_at=? WHERE broadcast_id=? AND telegram_id=?').run(status,retryAt,item.broadcast_id,item.telegram_id);
 const recordError=async(code,reason)=>this.db.prepare('INSERT INTO broadcast_errors(broadcast_id,telegram_id,code,reason) VALUES(?,?,?,?) ON CONFLICT(broadcast_id,telegram_id) DO UPDATE SET code=excluded.code,reason=excluded.reason').run(item.broadcast_id,item.telegram_id,String(code),String(reason).split(botToken).join('[redacted]').slice(0,300));
 if(item.delivery_blocked){await recordError('blocked','Telegram delivery is unavailable.');await update('skipped');continue;}
 if(item.enabled===0){await recordError('paused','Telegram updates are disabled for this account.');await update('skipped');continue;}
 try{
 const payload={chat_id:item.telegram_id,text:item.body,reply_markup:{inline_keyboard:[[{text:'Open PRUVO',web_app:{url:origin}}]]}};
 if(item.topic_id)payload.message_thread_id=item.topic_id;
 const photo=await this.db.prepare('SELECT data,mime,file_id FROM broadcast_photos WHERE broadcast_id=?').get(item.broadcast_id);
 let method='sendMessage',request={headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)};
 if(photo){
 method='sendPhoto';delete payload.text;payload.caption=item.body;
 if(photo.file_id){payload.photo=photo.file_id;request.body=JSON.stringify(payload);}
 else{const form=new FormData();for(const [key,value] of Object.entries(payload))form.set(key,typeof value==='object'?JSON.stringify(value):String(value));form.set('photo',new Blob([Buffer.from(photo.data.split(',')[1],'base64')],{type:photo.mime}),photo.mime==='image/png'?'broadcast.png':'broadcast.jpg');request={body:form};}
 }
 const response=await fetcher(`https://api.telegram.org/bot${botToken}/${method}`,{method:'POST',...request,signal:AbortSignal.timeout(photo?15000:5000)});
 const result=await response.json();
 if(result.ok!==true)await recordError(result.error_code||response.status||'telegram',result.description||'Telegram rejected the request without an error description.');
 if(result.ok){await rememberSent(this.store,item.telegram_id,result.result);await update('sent');const fileId=result.result?.photo?.at(-1)?.file_id;if(photo&&typeof fileId==='string')await this.db.prepare('UPDATE broadcast_photos SET file_id=? WHERE broadcast_id=?').run(fileId,item.broadcast_id).catch(()=>{});}
 else if(result.error_code===403){await update('skipped');await markDeliveryUnavailable(this.store,item.telegram_id);}
 else if(result.error_code===429){const seconds=Number.isSafeInteger(result.parameters?.retry_after)?Math.max(1,result.parameters.retry_after):60;await update('pending',this.store.now()+seconds*1000);break;}
 else if(result.error_code===400)await update('failed');
 else await update(item.attempts>=4?'failed':'pending',this.store.now()+60000);
 }catch{await recordError('network','Network timeout or response error; delivery could not be confirmed.');await update(item.attempts>=4?'failed':'pending',this.store.now()+60000);break;}
 // Conservative pacing, in addition to the global batch lease.
 await new Promise(resolve=>setTimeout(resolve,60));
 }
 return this.report(actor);
 }
}
