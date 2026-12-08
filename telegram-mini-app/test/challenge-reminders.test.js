import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../src/store.js';
import {Challenge,CHALLENGE} from '../src/challenge.js';
import {complete} from './helpers.js';
import {setSubscription,flushNotifications} from '../src/notifications.js';
import {queueChallengeReminders} from '../src/challenge-reminders.js';
test('challenge reminders include nonparticipants, refresh joined users and deduplicate sends',async t=>{
 let now=CHALLENGE.start+86400000;const s=await Store.open(':memory:',()=>now);t.after(()=>s.close());
 await new Challenge(s).initialize();await s.db.prepare('INSERT INTO challenge_partner VALUES(?,?,?)').run(CHALLENGE.id,'Partner','https://example.org');
 const ids=[];for(let i=0;i<3;i++){const a=await s.telegram({id:String(300+i),firstName:'Member',replayKey:String(i),startParam:''});const uid=await s.authenticate(a.token);await complete(s,uid);await setSubscription(s,String(300+i),i!==2);ids.push(uid);}
 const r=await Promise.all([queueChallengeReminders(s),queueChallengeReminders(s)]);assert.equal(r.reduce((n,r)=>n+r.challengeQueued,0),2);
 await new Challenge(s).join(ids[1]);const sent=[];
 await flushNotifications({store:s,botToken:'fixture',origin:'https://example.org',limit:10,fetcher:async(u,o)=>{sent.push(JSON.parse(o.body));return {json:async()=>({ok:true})};}});
 assert.equal(sent.length,2);assert.match(sent[0].text,/haven’t joined/);assert.match(sent[1].text,/still pending/);assert.match(sent[1].text,/Qualified friends/);assert.equal(sent[0].reply_markup.inline_keyboard[0][0].web_app.url,'https://example.org/#challenge');
 assert.equal((await queueChallengeReminders(s)).challengeQueued,0);
 now=CHALLENGE.end;assert.equal((await queueChallengeReminders(s)).challengeQueued,0);
});
