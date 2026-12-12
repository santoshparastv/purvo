import {fromNano,toNano} from '@ton/core';
import {CHALLENGE} from './challenge.js';
import {TonWithdrawals} from './ton-withdrawals.js';

// Only server-verified rewards enter this ledger. tPRU is never converted here.
export class EarnedTonWithdrawals extends TonWithdrawals {
 constructor(store,challenge,wallet,{treasury}={}){
  super(store,challenge,wallet,{enabled:true,treasury,live:true,closeAt:0});
  this.challenge=challenge;
  this.c={status:async uid=>{await this.creditChallenge(uid);return {requirementsMet:BigInt(await this.earned(uid))>0n};}};
 }
 async initialize(){
  await super.initialize();
  await this.s.db.exec(`CREATE TABLE IF NOT EXISTS ton_earnings(event_key TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),network TEXT NOT NULL,amount TEXT NOT NULL,source TEXT NOT NULL,created_at BIGINT NOT NULL);
  CREATE INDEX IF NOT EXISTS ton_earnings_user ON ton_earnings(user_id,network);`);
 }
 async creditChallenge(uid){
  if(this.s.now()<CHALLENGE.start)return;
  await this.s.tx(async()=>{
   const event=CHALLENGE.id+':'+uid;
   if(await this.s.db.prepare('SELECT 1 FROM ton_earnings WHERE event_key=?').get(event))return;
   const user=await this.s.db.prepare('SELECT kind FROM users WHERE id=?').get(uid);
   if(user?.kind!=='telegram'||!(await this.challenge.status(uid)).requirementsMet)return;
   await this.s.db.prepare('INSERT INTO ton_earnings(event_key,user_id,network,amount,source,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(event_key) DO NOTHING').run(event,uid,this.w.chain,toNano(String(CHALLENGE.reward)).toString(),'challenge:'+CHALLENGE.id,this.s.now());
  });
 }
 async earned(uid){const rows=await this.s.db.prepare('SELECT amount FROM ton_earnings WHERE user_id=? AND network=?').all(uid,this.w.chain);return rows.reduce((sum,r)=>sum+BigInt(r.amount),0n).toString();}
 async totals(uid){
  const history=await this.s.db.prepare('SELECT * FROM ton_withdrawals WHERE user_id=? AND network=? ORDER BY created_at DESC,id DESC').all(uid,this.w.chain);
  let paid=0n,reserved=0n;for(const r of history){if(r.status==='paid')paid+=BigInt(r.amount);else if(['pending','approved'].includes(r.status))reserved+=BigInt(r.amount);}
  const earned=BigInt(await this.earned(uid));
  return {earned:fromNano(earned),available:fromNano(earned>paid+reserved?earned-paid-reserved:0n),withdrawn:fromNano(paid),processing:fromNano(reserved),history};
 }
 async status(uid){const result=await super.status(uid);return {...result,reward:result.earned};}
}
