// TON Connect requests signatures only. This module never submits transactions.
export function createWalletController({api,toast,profile,configuration,escapeHTML,formatDate}){
  const $=s=>document.querySelector(s);let sdk=null,loadingSdk=null,request=0,pendingProof=null,working=false,verifying=false,connection=0,linked=null;
  async function loadSdk(){
    if(sdk)return sdk;
    if(loadingSdk)return loadingSdk;
    loadingSdk=(async()=>{
      if(!window.TON_CONNECT_UI)await new Promise((resolve,reject)=>{
        const script=document.createElement('script');script.src='/vendor/tonconnect-ui.min.js';
        const timer=setTimeout(()=>{script.remove();reject(new Error('Wallet service took too long to load. Please retry.'));},10000);
        script.onload=()=>{clearTimeout(timer);resolve();};script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error('Could not load wallet connection. Please retry.'));};document.head.append(script);
      });
      sdk=new window.TON_CONNECT_UI.TonConnectUI({manifestUrl:configuration().manifestUrl,analytics:{mode:'off'},actionsConfiguration:{twaReturnUrl:'https://t.me/pruvo_app_bot/pruvo_app'},uiPreferences:{theme:document.documentElement.dataset.theme==='light'?'LIGHT':'DARK'}});
      sdk.setConnectionNetwork(configuration().chain);
      sdk.onStatusChange(async wallet=>{
        if(!wallet||!pendingProof||verifying)return;
        const attempt=pendingProof,sequence=connection;
        const item=wallet.connectItems?.tonProof;
        verifying=true;setBusy(true);
        try{
          if(!item?.proof)throw Error('Approve the ownership request in your wallet, then connect again.');
          if(item.proof.payload!==attempt.payload)throw Error('This wallet request is out of date. Tap Connect to get a fresh request.');
          let data;
          try{
            data=await api('/wallet/verify',{address:wallet.account.address,chain:wallet.account.chain,publicKey:wallet.account.publicKey,walletStateInit:wallet.account.walletStateInit,proof:item.proof});
          }catch(e){
            // A lost response can follow a successful save. Read status before asking for another signature.
            if(!e.status){const saved=await api('/wallet').catch(()=>null);if(saved?.connected&&saved.address===wallet.account.address)data=saved;}
            if(!data)throw e;
          }
          if(sequence!==connection||!profile())return;
          linked=data;toast('Wallet connected.');await show();
        }catch(e){
          if(sequence===connection){
            if(sdk.connected)await sdk.disconnect().catch(()=>{});
            toast(e.message);
          }
        }finally{if(sequence===connection){pendingProof=null;verifying=false;setBusy(false);}}
      },()=>{pendingProof=null;verifying=false;setBusy(false);toast('Wallet connection was interrupted. Tap Connect to retry.');});
      return sdk;
    })();
    try{return await loadingSdk;}finally{loadingSdk=null;}
  }
  function setBusy(value){
    working=value;
    for(const id of ['wallet-connect','wallet-telegram']){const button=$('#'+id);if(button)button.disabled=value||!configuration().enabled;}
  }
  async function connect(telegram=false){
    if(working||verifying||!profile()?.onboarded)return;
    if(!configuration().enabled){toast('Wallet connection is not available yet.');return;}
    setBusy(true);const sequence=++connection;
    try{
      const client=await loadSdk();await client.connectionRestored;
      if(sequence!==connection)return;
      pendingProof=null;if(client.connected)await client.disconnect();
      client.closeModal();client.closeSingleWalletModal();
      client.setConnectionNetwork(configuration().chain);
      client.setConnectRequestParameters({state:'loading'});
      const challenge=await api('/wallet/challenge',{});
      if(sequence!==connection)return;
      client.setConnectRequestParameters({state:'ready',value:{tonProof:challenge.payload}});
      pendingProof=challenge;
      if(telegram)await client.openSingleWalletModal('telegram-wallet');else await client.openModal();
    }catch(e){if(sequence===connection){pendingProof=null;toast(e.message||'Wallet connection was cancelled.');}}
    finally{if(sequence===connection&&!verifying)setBusy(false);}
  }
  function paint(data){
    const p=profile();if(!p)return;
    $('#wallet-network').textContent='TON MAINNET';
    if(!data.connected){
      $('#wallet-panel').innerHTML=`<div class="wallet-empty"><span>◇</span><h2>Your wallet. Your control.</h2><p>Link a TON wallet to see your balance and recent activity. Approve an ownership signature in your wallet; connecting does not send funds.</p><button class="primary" id="wallet-telegram" ${configuration().enabled?'':'disabled'}>Connect Telegram · Walt <span>↗</span></button><button class="secondary" id="wallet-connect" ${configuration().enabled?'':'disabled'}>Connect another wallet <span>↗</span></button>${configuration().enabled?'':'<p class="practice-note">Wallet connection is not available yet.</p>'}</div><div class="wallet-safety"><strong>Keep your keys to yourself.</strong><p>PRUVO will never ask for your recovery phrase, private key or login code.</p></div>`;
      $('#wallet-connect').onclick=()=>connect(false);$('#wallet-telegram').onclick=()=>connect(true);setBusy(working);return;
    }
    $('#wallet-panel').innerHTML=`<div class="wallet-balance"><span class="kicker">YOUR TON BALANCE</span><h2>${data.balance===undefined?'—':p.settings.hideBalance?'••••':escapeHTML(data.balance)} <small>TON</small></h2><p>${data.balanceError?escapeHTML(data.balanceError):data.updatedAt?'Updated '+escapeHTML(formatDate(data.updatedAt)):'Loading network balance…'}</p></div><div class="wallet-address"><span class="account-tag">VERIFIED WALLET</span><p>${escapeHTML(data.friendlyAddress)}</p><button class="secondary" id="wallet-copy">Copy address</button><a class="secondary" href="${escapeHTML(data.explorerUrl)}" target="_blank" rel="noopener noreferrer">View on explorer ↗</a></div><div class="wallet-buttons"><button class="secondary" id="wallet-refresh">Refresh</button><button class="secondary" id="wallet-disconnect">Disconnect</button></div><p id="wallet-error" class="form-feedback" role="status">${data.balanceError?escapeHTML(data.balanceError):data.activityError?escapeHTML(data.activityError):data.networkMatches===false?'Reconnect on the selected network to view activity.':''}</p><div class="section-label"><h2>Recent activity</h2></div><div id="wallet-history">${data.transactions?data.transactions.map(t=>`<div class="history-row"><span>${t.direction==='received'?'Received':t.direction==='sent'?'Sent':'Network activity'}<small>${t.timestamp?escapeHTML(formatDate(t.timestamp)):'Time unavailable'}</small></span><strong>${p.settings.hideBalance?'••••':escapeHTML(t.amount)} TON<small>Fee ${escapeHTML(t.fee)} TON</small></strong></div>`).join('')||'<p class="practice-note">No recent transactions.</p>':data.activityError?'<p class="practice-note">Recent activity is unavailable. Try Refresh or view your wallet on the explorer.</p>':'<p class="practice-note">Loading activity…</p>'}</div><p class="footnote">tPRU are separate from wallet assets.<br>Your wallet stays in your control.</p>`;
    $('#wallet-copy').onclick=async()=>{try{await navigator.clipboard.writeText(data.friendlyAddress);toast('Wallet address copied.');}catch{toast('Copy the full address shown above.');}};
    $('#wallet-refresh').onclick=show;
    $('#wallet-disconnect').onclick=async event=>{
      const b=event.currentTarget;b.disabled=true;pendingProof=null;++connection;++request;
      try{linked=await api('/wallet/disconnect',{});if(sdk?.connected)await sdk.disconnect().catch(()=>{});paint(linked);toast('Wallet disconnected.');}
      catch(e){toast(e.message);b.disabled=false;}
    };
  }
  async function show(){
    if(!profile()?.onboarded)return;const sequence=++request;
    $('#wallet-panel').innerHTML='<p class="practice-note">Loading your wallet…</p>';
    try{
      const data=await api('/wallet');if(sequence!==request||!profile())return;linked=data;paint(data);
      if(data.connected&&data.networkMatches){
        let balance;
        try{balance=await api('/wallet/balance');if(sequence!==request||!profile())return;linked=balance;paint(balance);}
        catch(e){if(sequence===request&&profile())paint({...data,balanceError:'Balance unavailable. Tap Refresh to try again.',activityError:e.message});return;}
        try{const current=await api('/wallet/activity');if(sequence===request&&profile()){linked=current;paint(current);}}
        catch(e){if(sequence===request&&profile())paint({...balance,activityError:'Recent transactions are temporarily unavailable. Your balance is still available.'});}
      }
    }catch(e){if(sequence===request){$('#wallet-panel').innerHTML=`<p class="error-copy">${escapeHTML(e.message)}</p><button class="secondary" id="wallet-retry">Retry</button>`;$('#wallet-retry').onclick=show;}}
  }
  function reset(){++request;++connection;pendingProof=null;verifying=false;setBusy(false);linked=null;if(sdk?.connected)sdk.disconnect().catch(()=>{});}
  return {show,reset};
}
