import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createWalletController} from '../public/wallet.js';

test('refresh keeps cards visible and renders once after balance and activity settle',async t=>{
 const dom=new JSDOM('<span id="wallet-network"></span><div id="wallet-panel"><div class="wallet-assets">Existing assets</div><div id="ton-reward">Existing rewards</div></div>');
 const before={window:globalThis.window,document:globalThis.document};
 globalThis.window=dom.window;globalThis.document=dom.window.document;
 t.after(()=>{Object.assign(globalThis,before);dom.window.close();});
 const panel=document.querySelector('#wallet-panel'),assets=panel.firstElementChild,reward=document.querySelector('#ton-reward');
 let release,paints=0;
 const pending=new Promise(r=>release=r);
 const data={connected:true,networkMatches:true,friendlyAddress:'verified',explorerUrl:'https://tonviewer.com/verified'};
 const controller=createWalletController({api:async path=>path==='/wallet'?data:path==='/wallet/balance'?{...data,balance:'1.25'}:pending,
 profile:()=>({onboarded:true,settings:{}}),configuration:()=>({enabled:true}),toast:()=>{},escapeHTML:String,formatDate:String,onRewards:()=>paints++});
 const loading=controller.show();await new Promise(r=>setImmediate(r));
 assert.equal(panel.firstElementChild,assets);
 assert.equal(document.querySelector('#ton-reward'),reward);
 assert.equal(paints,0);
 release({...data,transactions:[]});await loading;
 assert.equal(paints,1);
 assert.equal(document.querySelector('#ton-reward'),reward);
 assert.match(document.querySelector('.wallet-assets').textContent,/1\.250 TON/);
});

for(const balanceFailure of [false,true])test(balanceFailure?'wallet network errors replace the balance loading message with a visible retry state':'wallet renders a successful balance even when history fails',async t=>{
  const dom=new JSDOM('<span id="wallet-network"></span><div id="wallet-panel"></div>');
  const before={window:globalThis.window,document:globalThis.document};
  globalThis.window=dom.window;globalThis.document=dom.window.document;
  t.after(()=>{Object.assign(globalThis,before);dom.window.close();});
  const linked={connected:true,networkMatches:true,friendlyAddress:'verified-address',explorerUrl:'https://tonviewer.com/verified-address'};
  const controller=createWalletController({
    api:async path=>{if(path==='/wallet')return linked;if(path==='/wallet/balance'&&!balanceFailure)return {...linked,balance:'3.500000001',updatedAt:1};throw Error('Provider unavailable');},
    profile:()=>({onboarded:true,settings:{hideBalance:false}}),configuration:()=>({enabled:true}),toast:()=>{},escapeHTML:x=>String(x),formatDate:()=> 'now'
  });
  await controller.show();
  const card=dom.window.document.querySelector('.wallet-balance');
  assert.ok(!card.textContent.includes('Loading network balance'));
  assert.ok(dom.window.document.querySelector('#wallet-refresh'));
  if(balanceFailure)assert.match(card.textContent,/Balance unavailable/);else assert.match(card.textContent,/3\.500/);
  assert.match(dom.window.document.querySelector('#wallet-history').textContent,/unavailable/);
});

for(const scenario of ['telegram','other','refresh','rejected','lost-response','reset'])test(`wallet connection: ${scenario}`,async t=>{
  const dom=new JSDOM('<span id="wallet-network"></span><div id="wallet-panel"></div>');
  const before={window:globalThis.window,document:globalThis.document};
  globalThis.window=dom.window;globalThis.document=dom.window.document;
  t.after(()=>{Object.assign(globalThis,before);dom.window.close();});
  let callback,client,options,release,connected=false,challenge=0;
  const messages=[];
  const linked={connected:true,address:'0:abc',friendlyAddress:'verified',networkMatches:false,explorerUrl:'https://tonviewer.com/verified'};
  class Client{
    constructor(o){options=o;client=this;this.connectionRestored=Promise.resolve();}
    setConnectionNetwork(){} onStatusChange(fn){callback=fn;}
    setConnectRequestParameters(p){this.parameters=p;}
    closeModal(){} closeSingleWalletModal(){}
    async openSingleWalletModal(name){this.opened=name;}
    async openModal(){this.opened='all';}
    async disconnect(){this.connected=false;this.disconnected=true;}
  }
  dom.window.TON_CONNECT_UI={TonConnectUI:Client};
  const controller=createWalletController({api:async(path)=>{
    if(path==='/wallet')return connected?linked:{connected:false};
    if(path==='/wallet/challenge')return {payload:`nonce-${++challenge}`};
    if(path==='/wallet/verify'){
      if(scenario==='rejected')throw Object.assign(Error('Invalid signature'),{status:400});
      if(scenario==='refresh'||scenario==='reset')await new Promise(r=>release=r);
      connected=true;
      if(scenario==='lost-response')throw Error('Network interrupted');
      return linked;
    }
    throw Error(path);
  },profile:()=>({onboarded:true,settings:{}}),configuration:()=>({enabled:true,chain:'-239',manifestUrl:'https://app.test/tonconnect-manifest.json'}),toast:m=>messages.push(m),escapeHTML:String,formatDate:String});
  await controller.show();
  await dom.window.document.querySelector(scenario==='other'?'#wallet-connect':'#wallet-telegram').onclick();
  assert.equal(client.opened,scenario==='other'?'all':'telegram-wallet');
  assert.equal(options.actionsConfiguration.twaReturnUrl,'https://t.me/pruvo_app_bot/pruvo_app');
  assert.equal(client.parameters.value.tonProof,'nonce-1');
  client.connected=true;
  const result=callback({account:{address:'0:abc',chain:'-239'},connectItems:{tonProof:{proof:{payload:'nonce-1'}}}});
  if(scenario==='refresh'){await controller.show();release();}
  if(scenario==='reset'){controller.reset();release();}
  await result;
  if(scenario==='reset'){assert.ok(!messages.includes('Wallet connected.'));return;}
  if(scenario==='rejected'){
    assert.equal(client.disconnected,true);
    assert.equal(dom.window.document.querySelector('#wallet-telegram').disabled,false);
    await dom.window.document.querySelector('#wallet-telegram').onclick();
    assert.equal(client.parameters.value.tonProof,'nonce-2');
  }else{
    assert.ok(messages.includes('Wallet connected.'));
    assert.match(dom.window.document.querySelector('#wallet-panel').textContent,/MAIN WALLET BALANCE/);
  }
});
