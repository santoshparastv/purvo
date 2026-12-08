// Local-only smoke benchmark. Never targets production or sends Telegram messages.
import {performance} from 'node:perf_hooks';
import {once} from 'node:events';
import {createApp} from '../src/server.js';
import {complete} from '../test/helpers.js';
const {server,store}=await createApp();server.listen(0,'127.0.0.1');await once(server,'listening');
const origin=`http://127.0.0.1:${server.address().port}`,users=[];
try{
 for(let i=0;i<100;i++){const a=await store.sandbox();await complete(store,await store.authenticate(a.token));users.push(a.token);}
 let next=0,errors=0;const times=[],start=performance.now();
 await Promise.all(Array.from({length:100},async()=>{
  while(next<1000){const i=next++,t=performance.now();const r=await fetch(origin+'/api/me',{headers:{Cookie:'pruvo_session='+users[i%users.length]},signal:AbortSignal.timeout(30000)});await r.text();if(r.status!==200)errors++;times.push(performance.now()-t);}
 }));
 times.sort((a,b)=>a-b);console.log(JSON.stringify({scope:'Local SQLite smoke test; NOT Vercel/PostgreSQL capacity certification',requests:times.length,concurrency:100,accounts:100,errors,elapsedMs:Math.round(performance.now()-start),p50Ms:Math.round(times[Math.floor(times.length*.5)]),p95Ms:Math.round(times[Math.floor(times.length*.95)]),p99Ms:Math.round(times[Math.floor(times.length*.99)])},null,2));
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));await store.close();}
