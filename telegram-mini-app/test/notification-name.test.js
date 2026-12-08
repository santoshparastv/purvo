import test from 'node:test';
import assert from 'node:assert/strict';
import {notificationName} from '../src/notification-name.js';
test('notifications prefer a real name and never use generated usernames',async()=>{
 const name=row=>notificationName({db:{prepare:()=>({get:async()=>row})}},'fixture');
 assert.equal(await name({full_name:'Priya Sharma',username:'user_0786a0d29ad9d507',name:'Priya'}),'Priya Sharma');
 assert.equal(await name({full_name:'',username:'priya_s',name:'Priya'}),'priya_s');
 assert.equal(await name({full_name:'',username:'user_0786a0d29ad9d507',name:'Priya'}),'Priya');
 assert.equal(await name({full_name:'',username:'user_0786a0d29ad9d507',name:'fren'}),'Your friend');
 assert.equal(await name({full_name:'Priya\nSharma',username:'priya_s'}),'Priya Sharma');
});
