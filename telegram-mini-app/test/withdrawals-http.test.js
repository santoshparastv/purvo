import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/server.js';
test('withdrawal pilot rejects production database and mainnet activation',async()=>{
 await assert.rejects(createApp({withdrawalPilot:true,database:'postgresql://unused'}),/isolated local/);
 await assert.rejects(createApp({withdrawalPilot:true,tonNetwork:'mainnet'}),/testnet-only/);
});
test('withdrawal HTTP routes require session, same origin and admin permissions',async t=>{
 const app=await createApp({withdrawalPilot:true,tonNetwork:'testnet'});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>app.server.close(r));await app.store.close();});
 const base='http://127.0.0.1:'+app.server.address().port;
 const get=await fetch(base+'/api/ton-reward');assert.equal(get.status,401);
 const post=await fetch(base+'/api/ton-withdrawal',{method:'POST',headers:{origin:'https://evil.example','content-type':'application/json'},body:'{}'});assert.equal(post.status,403);
 const admin=await fetch(base+'/api/portal/ton-withdrawals');assert.equal(admin.status,401);
 const cfg=await (await fetch(base+'/api/config')).json();assert.equal(cfg.wallet.chain,'-3');assert.equal(cfg.withdrawalPilot,true);
});
