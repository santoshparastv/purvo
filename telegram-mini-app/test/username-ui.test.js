import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {watchUsername} from '../public/username.js';
const tick=()=>new Promise(resolve=>setTimeout(resolve,5));
test('availability blocks taken names and ignores stale responses after typing another name',async t=>{
  const dom=new JSDOM('<input><p></p><button>Continue</button><button>Save</button>');t.after(()=>dom.window.close());
  const input=dom.window.document.querySelector('input'),status=dom.window.document.querySelector('p'),buttons=[...dom.window.document.querySelectorAll('button')],requests=[];
  const checker=watchUsername({input,status,buttons,delay:0,api:path=>new Promise(resolve=>requests.push({path,resolve}))});t.after(()=>checker.dispose());
  const type=async value=>{input.value=value;input.dispatchEvent(new dom.window.Event('input'));await tick();};
  assert.ok(buttons.every(x=>x.disabled));await type('first_name');await type('second_name');
  requests[0].resolve({available:true,message:'Available'});await tick();assert.ok(buttons.every(x=>x.disabled));
  requests[1].resolve({available:false,message:'Taken. Choose another.'});await tick();assert.match(status.textContent,/Taken/);assert.ok(buttons.every(x=>x.disabled));
  await type('third_name');requests[2].resolve({available:true,message:'Available'});await tick();
  assert.ok(buttons.every(x=>!x.disabled));assert.equal(await checker.ensure(),true);
});
test('network failure and invalid names cannot unlock Continue; retry can recover',async t=>{
  const dom=new JSDOM('<input value="valid_name"><p></p><button>Continue</button>');t.after(()=>dom.window.close());
  const input=dom.window.document.querySelector('input'),status=dom.window.document.querySelector('p'),button=dom.window.document.querySelector('button');let fail=true,calls=0;
  const checker=watchUsername({input,status,buttons:[button],api:async()=>{calls++;if(fail)throw Error();return {available:true,message:'Available'};}});t.after(()=>checker.dispose());
  await tick();assert.equal(button.disabled,true);assert.match(status.textContent,/Retry/);fail=false;await checker.check();assert.equal(button.disabled,false);
  input.value='x';await checker.check();assert.equal(button.disabled,true);assert.equal(calls,2);
});
test('optional blank username uses the Telegram fallback without a second name prompt',async t=>{
 const dom=new JSDOM('<input><p></p><button>Continue</button>');t.after(()=>dom.window.close());const input=dom.window.document.querySelector('input'),status=dom.window.document.querySelector('p'),button=dom.window.document.querySelector('button');let calls=0;
 const checker=watchUsername({input,status,buttons:[button],optional:true,fallback:'telegram_member',api:async()=>{calls++;return {available:true,message:'Available'};}});t.after(()=>checker.dispose());assert.equal(await checker.ensure(),true);assert.equal(button.disabled,false);assert.match(status.textContent,/@telegram_member/);assert.equal(calls,0);
 input.value='custom_member';assert.equal(await checker.check(),true);assert.equal(calls,1);
});
