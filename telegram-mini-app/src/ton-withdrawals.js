import {randomUUID} from 'node:crypto';
import {Address,beginCell,Cell,loadTransaction,toNano,fromNano} from '@ton/core';
import {HttpError} from './auth.js';
import {CHALLENGE} from './challenge.js';
const fail=(status,message)=>{throw new HttpError(status,message);};
const admin=a=>{if(a?.role!=='admin')fail(403,'Admin access required.');};
export class TonWithdrawals{
 constructor(store,challenge,wallet,{enabled=false,treasury='',closeAt=CHALLENGE.end,mainnetTest=null,live=false}={}){this.live=live;if(live&&(wallet.network!=='mainnet'||!treasury||mainnetTest))throw Error('Live withdrawals require a mainnet treasury.');this.mainnetTest=mainnetTest;if(mainnetTest){if(wallet.network!=='mainnet'||!treasury||!mainnetTest.recipient||mainnetTest.amount!=='0.02')throw Error('Mainnet test requires treasury, recipient and 0.02 TON limit.');this.testRecipient=Address.parse(mainnetTest.recipient).toRawString();}this.checks=new Map();this.closeAt=closeAt;this.s=store;this.c=challenge;this.w=wallet;this.enabled=enabled;this.treasury=treasury?Address.parse(treasury).toRawString():'';if(enabled&&wallet.network!=='testnet'&&!mainnetTest&&!live)throw Error('Withdrawal pilot is testnet-only. Mainnet release is not enabled.');}
 async initialize(){if(!this.enabled)return;const schema=`CREATE TABLE IF NOT EXISTS ton_withdrawals(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),campaign TEXT NOT NULL,network TEXT NOT NULL,
 amount TEXT NOT NULL,address TEXT NOT NULL,treasury TEXT NOT NULL,comment TEXT NOT NULL UNIQUE,
 status TEXT NOT NULL CHECK(status IN ('pending','approved','paid','rejected')),created_at BIGINT NOT NULL,
 approved_at BIGINT,valid_until BIGINT,paid_at BIGINT,tx_hash TEXT UNIQUE,note TEXT NOT NULL DEFAULT '',
 min_lt TEXT,payment_comment TEXT,request_key TEXT UNIQUE);`;await this.s.db.exec(schema);
 if(this.s.db.kind==='postgres')return;
 const columns=await this.s.db.prepare('PRAGMA table_info(ton_withdrawals)').all();
 if(!columns.some(c=>c.name==='request_key'))await this.s.tx(async()=>{await this.s.db.exec('ALTER TABLE ton_withdrawals RENAME TO ton_withdrawals_legacy');await this.s.db.exec(schema);const names=columns.map(c=>c.name).join(',');await this.s.db.exec(`INSERT INTO ton_withdrawals (${names}) SELECT ${names} FROM ton_withdrawals_legacy; DROP TABLE ton_withdrawals_legacy;`);});
 const current=await this.s.db.prepare('PRAGMA table_info(ton_withdrawals)').all();if(!current.some(c=>c.name==='payment_comment'))await this.s.db.exec("ALTER TABLE ton_withdrawals ADD COLUMN payment_comment TEXT");
 if(!current.some(c=>c.name==='min_lt'))await this.s.db.exec("ALTER TABLE ton_withdrawals ADD COLUMN min_lt TEXT");
 }
 guard(){if(!this.enabled)fail(404,'TON withdrawals are not enabled.');}
 async row(uid){return this.s.db.prepare('SELECT * FROM ton_withdrawals WHERE user_id=? AND campaign=? AND network=? ORDER BY created_at DESC,id DESC LIMIT 1').get(uid,CHALLENGE.id,this.w.chain);}
 async status(uid){if(!this.enabled)return {enabled:false};const [c,w,saved]=await Promise.all([this.c.status(uid),this.w.status(uid),this.row(uid)]);let r=saved;let verificationUnavailable=false;if(r?.status==='approved'){try{r=await this.reconcile(r);}catch(error){if(error.status!==503)throw error;verificationUnavailable=true;}}const totals=await this.totals(uid,c.requirementsMet);return {...totals,verificationUnavailable,enabled:true,network:this.w.network,reward:this.mainnetTest?.amount||CHALLENGE.reward,qualified:c.requirementsMet,closed:this.s.now()>=this.closeAt,configured:!!this.treasury,wallet:w,withdrawal:r||null};}
 async totals(uid,qualified){const rows=await this.s.db.prepare('SELECT * FROM ton_withdrawals WHERE user_id=? AND campaign=? AND network=? ORDER BY created_at DESC,id DESC').all(uid,CHALLENGE.id,this.w.chain);let reserved=0n,paid=0n;for(const r of rows){if(r.status==='paid')paid+=BigInt(r.amount);if(['pending','approved'].includes(r.status))reserved+=BigInt(r.amount);}const earned=qualified||rows.length?toNano(this.mainnetTest?.amount||String(CHALLENGE.reward)):0n;return {available:fromNano(earned>paid+reserved?earned-paid-reserved:0n),withdrawn:fromNano(paid),processing:fromNano(reserved),history:rows};}
 async request(uid,{amount,requestKey}={}){this.guard();await this.s.requireOnboarding(uid);return this.s.tx(async()=>{
 if(requestKey!==undefined&&(typeof requestKey!=='string'||!/^[-a-zA-Z0-9]{16,80}$/.test(requestKey)))fail(400,'Invalid request reference.');
 if(requestKey){const prior=await this.s.db.prepare('SELECT * FROM ton_withdrawals WHERE request_key=?').get(requestKey);if(prior){if(prior.user_id!==uid)fail(409,'Request reference already used.');return prior;}}
 const existing=await this.row(uid);if(!requestKey&&existing)return existing;
 if(existing&&['pending','approved'].includes(existing.status))fail(409,'Wait for your current withdrawal to complete.');
 if(this.s.now()<this.closeAt)fail(409,'Withdrawals open after the challenge closes.');
 if(!(await this.c.status(uid)).requirementsMet)fail(403,'Complete all challenge qualification requirements.');
 if(!this.treasury)fail(503,'The payout wallet is not configured yet.');
 const wallet=await this.w.status(uid);if(!wallet.connected||!wallet.networkMatches)fail(409,'Connect and verify a wallet on the selected TON network first.');
 if(this.mainnetTest){if(wallet.address!==this.testRecipient)fail(403,'Connect the configured mainnet test recipient.');const used=await this.s.db.prepare("SELECT id FROM ton_withdrawals WHERE network=? AND status IN ('pending','approved','paid') LIMIT 1").get(this.w.chain);if(used)fail(409,'Mainnet test already reserved or paid. Reconcile the existing request.');}
 const totals=await this.totals(uid,true),input=amount===undefined?totals.available:amount;
 if(typeof input!=='string'||!/^\d+(\.\d{1,9})?$/.test(input)||input.length>30)fail(400,'Enter a TON amount with up to 9 decimal places.');
 const nano=toNano(input);if(nano<=0n||nano>toNano(totals.available))fail(400,'Amount must be greater than zero and no more than your available reward balance.');
 if(this.mainnetTest&&nano!==toNano(this.mainnetTest.amount))fail(400,'Mainnet test amount must be exactly 0.02 TON.');
 const id=randomUUID(),comment='PRUVO:'+id;
 await this.s.db.prepare('INSERT INTO ton_withdrawals(id,user_id,campaign,network,amount,address,treasury,comment,status,created_at,request_key,payment_comment) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,uid,CHALLENGE.id,this.w.chain,nano.toString(),wallet.address,this.treasury,comment,'pending',Math.max(this.s.now(),Number(existing?.created_at||0)+1),requestKey||id,'PRUVO APP');return this.s.db.prepare('SELECT * FROM ton_withdrawals WHERE id=?').get(id);
 });}
 async report(actor){admin(actor);this.guard();const pending=await this.s.db.prepare("SELECT * FROM ton_withdrawals WHERE status='approved' LIMIT 20").all();for(const r of pending){try{await this.reconcile(r);}catch(error){if(error.status!==503)throw error;}}return {network:this.w.network,treasury:this.treasury,rows:await this.s.db.prepare('SELECT w.*,u.name FROM ton_withdrawals w JOIN users u ON u.id=w.user_id ORDER BY w.created_at DESC LIMIT 200').all()};}
 async restoreExpired(actor,id){
  admin(actor);this.guard();
 const row=await this.s.db.prepare('SELECT * FROM ton_withdrawals WHERE id=?').get(String(id));if(!row)fail(404,'Withdrawal not found.');
  if(!this.live||row.network!==this.w.chain||row.status!=='approved'||!row.valid_until||!row.approved_at||row.min_lt==null||row.tx_hash)fail(409,'This withdrawal cannot be reopened.');
  const safeAfter=Number(row.valid_until)+60;
  if(this.s.now()<safeAfter*1000)fail(409,'Wait for the wallet request to expire and the network to sync.');
  const read=async(method,params)=>{
   try{return await this.w.rpc(method,params);}catch(error){
    if(error.status!==503)throw error;
    await new Promise(resolve=>setTimeout(resolve,1200));
    return this.w.rpc(method,params);
   }
  };
  const info=await read('getAddressInformation',{address:row.treasury});
  const recipient=await read('getAddressInformation',{address:row.address});
  if(!(Number(info?.sync_utime)>=safeAfter&&Number(recipient?.sync_utime)>=safeAfter))fail(503,'Network data is still syncing. Check again shortly.');
  const last=await read('getTransactions',{address:row.treasury,limit:1,archival:true});
  let tx;
  try{tx=loadTransaction(Cell.fromBase64(last[0].data).beginParse());}catch{fail(503,'Cannot verify treasury activity.');}
  if(tx.lt.toString()!==String(info.last_transaction_id?.lt)||tx.now>=Math.floor(row.approved_at/1000)||String(recipient.last_transaction_id?.lt)!==String(row.min_lt))fail(409,'Wallet activity changed. Check payment and review the transaction history before retrying.');
  const changed=await this.s.tx(()=>this.s.db.prepare("UPDATE ton_withdrawals SET status='pending',approved_at=NULL,valid_until=NULL,min_lt=NULL,note='Previous signing request expired. No transfer detected.' WHERE id=? AND status='approved' AND approved_at=? AND tx_hash IS NULL").run(row.id,row.approved_at));
  if(!changed.changes)fail(409,'Withdrawal changed. Refresh the list.');
  this.checks.delete(row.id);
  return {status:'pending'};
 }
 async review(actor,{id,decision,note=''}){admin(actor);this.guard();
 if(decision==='restore')return this.restoreExpired(actor,id);
 return this.s.tx(async()=>{
 const row=await this.s.db.prepare('SELECT * FROM ton_withdrawals WHERE id=?').get(String(id));if(!row)fail(404,'Withdrawal not found.');
 if(row.status!=='pending')fail(409,'This request was already reviewed. Use Check payment to reconcile it.');
 if(decision==='reject'){if(typeof note!=='string'||note.trim().length<5||note.length>500)fail(400,'Add a rejection reason (5–500 characters).');await this.s.db.prepare("UPDATE ton_withdrawals SET status='rejected',note=? WHERE id=?").run(note.trim(),row.id);return {status:'rejected'};}
 if(decision!=='approve')fail(400,'Select approve or reject.');
 if(!(await this.c.status(row.user_id)).requirementsMet)fail(409,'User no longer meets qualification requirements.');
 if(this.mainnetTest&&(row.address!==this.testRecipient||row.treasury!==this.treasury||row.network!==this.w.chain||row.amount!==toNano(this.mainnetTest.amount).toString()))fail(409,'Request does not match mainnet test configuration.');
 if(this.live){
 const recent=await this.w.rpc('getTransactions',{address:row.address,limit:1,archival:true});
 if(!Array.isArray(recent))fail(503,'Cannot establish payment verification baseline. Retry approval later.');
 let lt='0';if(recent.length){try{lt=loadTransaction(Cell.fromBase64(recent[0].data).beginParse()).lt.toString();}catch{fail(503,'Cannot verify latest recipient transaction.');}}
 if(row.network!==this.w.chain)fail(409,'Withdrawal network does not match the treasury network.');
 // Bind the sender at approval. Reconciliation keeps using that saved sender.
 row.treasury=this.treasury;
 await this.s.db.prepare('UPDATE ton_withdrawals SET min_lt=?,treasury=? WHERE id=?').run(lt,row.treasury,row.id);
 }
 const validUntil=Math.floor(this.s.now()/1000)+300;
 await this.s.db.prepare("UPDATE ton_withdrawals SET status='approved',approved_at=?,valid_until=? WHERE id=?").run(this.s.now(),validUntil,row.id);
 return {status:'approved',transaction:{validUntil,network:this.w.chain,from:row.treasury,messages:[{address:Address.parse(row.address).toString({bounceable:false,testOnly:this.w.network==='testnet'}),amount:row.amount,payload:beginCell().storeUint(0,32).storeStringTail(row.payment_comment||row.comment).endCell().toBoc().toString('base64')}]}};
 });}
 async confirm(actor,{id}){admin(actor);this.guard();const row=await this.s.db.prepare('SELECT * FROM ton_withdrawals WHERE id=?').get(String(id));if(!row)fail(404,'Withdrawal not found.');if(row.status==='paid')return row;if(row.status!=='approved')fail(409,'Approve this withdrawal first.');
 const result=await this.reconcile(row);if(result.status!=='paid'&&result.note?.startsWith('Transfer received'))fail(409,result.note);if(result.status!=='paid')fail(409,'No successful matching transfer found yet. Wait for confirmation, then check again. Do not send a second payment.');return result;
 }
 async reconcile(row){
 const cached=this.checks.get(row.id);if(cached&&cached.until>this.s.now())return cached.promise;
 const promise=(async()=>{
 const transactions=await this.w.rpc('getTransactions',{address:row.address,limit:100,archival:true});
 const used=await this.s.db.prepare("SELECT tx_hash FROM ton_withdrawals WHERE tx_hash IS NOT NULL").all();const hashes=new Set(used.map(r=>r.tx_hash));const unmatched=transactions.filter(raw=>{try{return !hashes.has(Cell.fromBase64(raw.data).hash().toString('hex'));}catch{return false;}});const hash=findReceipt(unmatched,row);if(!hash){const issue=findStorageFeeReceipt(transactions,row);if(issue){await this.s.db.prepare("UPDATE ton_withdrawals SET note=? WHERE id=? AND status='approved'").run(issue,row.id);return {...row,note:issue};}return row;}
 const result=await this.s.tx(async()=>{await this.s.db.prepare("UPDATE ton_withdrawals SET status='paid',paid_at=?,tx_hash=? WHERE id=? AND status='approved'").run(this.s.now(),hash,row.id);return this.s.db.prepare('SELECT * FROM ton_withdrawals WHERE id=?').get(row.id);});
 this.w.cache?.delete(row.user_id);this.w.balanceCache?.delete(row.user_id);
 return result;
 })();
 this.checks.set(row.id,{until:this.s.now()+10000,promise});
 if(this.checks.size>500)this.checks.delete(this.checks.keys().next().value);
 try{return await promise;}catch(error){this.checks.delete(row.id);throw error;}
 }

}
export function findReceipt(transactions,row){
 for(const raw of transactions||[]){try{
 const cell=Cell.fromBase64(raw.data),tx=loadTransaction(cell.beginParse()),m=tx.inMessage,d=tx.description;
 if(row.min_lt!=null&&tx.lt<=BigInt(row.min_lt))continue;
 if(!m||m.info.type!=='internal'||m.info.bounced||!m.info.src.equals(Address.parse(row.treasury))||!m.info.dest.equals(Address.parse(row.address))||m.info.value.coins!==BigInt(row.amount)||tx.now<Math.floor((row.approved_at||row.created_at)/1000))continue;
 if(d.type!=='generic')continue;
 // An undeployed recipient can receive a non-bouncing transfer without running VM code.
 // Accept only the exact credited amount, no bounce/action, and retained account funds.
 const creditedUndeployed=d.computePhase.type==='skipped'&&d.computePhase.reason==='no-state'
   &&m.info.bounce===false&&!d.bouncePhase&&!d.actionPhase&&!d.destroyed
   &&tx.endStatus==='uninitialized'&&d.creditPhase?.credit.coins===BigInt(row.amount);
 const executed=d.computePhase.type==='vm'&&d.computePhase.success&&!d.aborted
   &&(!d.actionPhase||d.actionPhase.success);
 if(!executed&&!creditedUndeployed)continue;
 const body=m.body.beginParse();if(body.loadUint(32)!==0||body.loadStringTail()!==(row.payment_comment||row.comment))continue;
 return cell.hash().toString('hex');
 }catch{}}
 return null;
}

export function findStorageFeeReceipt(transactions,row){
 for(const raw of transactions||[]){try{
 const tx=loadTransaction(Cell.fromBase64(raw.data).beginParse()),m=tx.inMessage,d=tx.description;
 if(row.min_lt!=null&&tx.lt<=BigInt(row.min_lt))continue;
 if(m?.info.type!=='internal'||m.info.bounced||m.info.bounce||!m.info.src.equals(Address.parse(row.treasury))||!m.info.dest.equals(Address.parse(row.address))||m.info.value.coins!==BigInt(row.amount)||tx.now<Math.floor((row.approved_at||row.created_at)/1000))continue;
 const b=m.body.beginParse();if(b.loadUint(32)!==0||b.loadStringTail()!==(row.payment_comment||row.comment))continue;
 if(d.type==='generic'&&d.aborted&&d.computePhase.type==='skipped'&&d.computePhase.reason==='no-gas'&&!d.bouncePhase&&d.creditPhase?.credit.coins===BigInt(row.amount)&&d.storagePhase?.storageFeesCollected===BigInt(row.amount))
 return 'Transfer received, but the entire '+fromNano(BigInt(row.amount))+' TON was consumed by recipient account storage fees. No spendable reward was credited. Manual review required; do not resend.';
 }catch{}}
 return null;
}
