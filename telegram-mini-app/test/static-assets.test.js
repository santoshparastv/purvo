import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/index.js';
import {serveStatic} from '../src/static-assets.js';
function response(){return {headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},writeHead(code,headers){this.statusCode=code;Object.entries(headers||{}).forEach(([k,v])=>this.setHeader(k,v));},end(body){this.body=body;}};}
test('Mini App and Admin shell load without a database or Telegram secret',async()=>{
 for(const url of ['/','/admin','/app.js','/portal.css']){
  const res=response();await handler({method:'GET',url,headers:{}},res);
  assert.equal(res.statusCode,200);assert.ok(res.body.length);assert.ok(res.headers['content-security-policy']);
  assert.equal(res.headers['set-cookie'],undefined);
 }
});
test('static files revalidate with ETags and support HEAD',async()=>{
 const first=response();await serveStatic({method:'GET',url:'/app.js',headers:{}},first);
 const cached=response();await serveStatic({method:'GET',url:'/app.js',headers:{'if-none-match':first.headers.etag}},cached);
 assert.equal(cached.statusCode,304);assert.equal(cached.body,undefined);
 const head=response();await serveStatic({method:'HEAD',url:'/app.js',headers:{}},head);
 assert.equal(head.statusCode,200);assert.equal(head.body,undefined);assert.equal(head.headers['content-length'],first.body.length);
});
test('static allowlist never serves APIs, private paths or mutation requests',async()=>{
 for(const url of ['/api/me','/.env','/src/store.js','/data/pruvo.sqlite','/%2e%2e/.env'])assert.equal(await serveStatic({method:'GET',url,headers:{}},response()),false);
 assert.equal(await serveStatic({method:'POST',url:'/',headers:{}},response()),false);
});
