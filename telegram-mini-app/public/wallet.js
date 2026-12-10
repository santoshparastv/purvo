// Display-only rounding; transaction values retain their original nanoTON precision.
export function formatTonBalance(value){
 const match=/^(\d+)(?:\.(\d+))?$/.exec(String(value??''));
 if(!match)return '—';
 const fraction=(match[2]||'').padEnd(4,'0');
 const milli=BigInt(match[1])*1000n+BigInt(fraction.slice(0,3))+(fraction[3]>='5'?1n:0n);
 return (milli/1000n).toString()+'.'+(milli%1000n).toString().padStart(3,'0');
}
// Wallet sends require explicit confirmation in the connected wallet.
export function createWalletController({api,toast,profile,configuration,escapeHTML,formatDate,sheet,close,onRewards=()=>{}}){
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
      },err=>{pendingProof=null;verifying=false;setBusy(false);const detail=String(err?.message||'Wallet did not return a connection response.');const message='Connection failed: '+detail+' Check that the wallet is on TON '+configuration().network+'.';toast(message);let feedback=$('#wallet-connect-error');if(!feedback){feedback=document.createElement('p');feedback.id='wallet-connect-error';feedback.className='form-feedback';feedback.setAttribute('role','alert');$('#wallet-panel').append(feedback);}feedback.textContent=message;});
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
      const client=await loadSdk();await client.connectionRestored;$('#wallet-connect-error')?.remove();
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
    const previousReward=$('#ton-reward');
    $('#wallet-network').textContent=configuration().network==='testnet'?'TON TESTNET':'TON MAINNET';
    if(!data.connected){
      $('#wallet-panel').innerHTML=`<div class="wallet-empty"><span>◇</span><h2>Your wallet. Your control.</h2><p>${configuration().network==='testnet'?'Select Testnet inside your wallet before connecting. Open this app using its HTTPS test link.':'Link a TON wallet to see your balance and recent activity.'} Approve an ownership signature in your wallet; connecting does not send funds.</p><button class="primary" id="wallet-telegram" ${configuration().enabled?'':'disabled'}>Connect Telegram · Walt <span>↗</span></button><button class="secondary" id="wallet-connect" ${configuration().enabled?'':'disabled'}>Connect another wallet <span>↗</span></button>${configuration().enabled?'':'<p class="practice-note">Wallet connection is not available yet.</p>'}</div><div class="wallet-safety"><strong>Keep your keys to yourself.</strong><p>PRUVO will never ask for your recovery phrase, private key or login code.</p></div>`;
      $('#wallet-connect').onclick=()=>connect(false);$('#wallet-telegram').onclick=()=>connect(true);setBusy(working);const points=document.createElement('article');points.className='wallet-tpru';points.innerHTML=`<span class="kicker">tPRU BALANCE</span><h2>${p.settings.hideBalance?'••••':Number(p.points||0).toLocaleString('en-US')} <small>tPRU</small></h2><p>Will convert to PRUVO</p>`;$('#wallet-panel').append(points);onRewards();return;
    }
    $('#wallet-panel').innerHTML=`<div class="wallet-balance"><span class="kicker">MAIN WALLET BALANCE</span><h2>${data.balance===undefined?'—':p.settings.hideBalance?'••••':formatTonBalance(data.balance)} <small>TON</small></h2><p>${data.balanceError?escapeHTML(data.balanceError):data.updatedAt?'Updated '+escapeHTML(formatDate(data.updatedAt)):'Loading network balance…'}</p><div class="wallet-primary-actions"><button id="wallet-send" class="secondary">Send</button><button id="wallet-receive" class="primary">Receive</button></div></div><article class="wallet-tpru"><span class="kicker">tPRU BALANCE</span><h2>${p.settings.hideBalance?'••••':Number(p.points||0).toLocaleString('en-US')} <small>tPRU</small></h2><p>Will convert to PRUVO</p></article><div class="wallet-address"><span class="account-tag">VERIFIED WALLET</span><p>${escapeHTML(data.friendlyAddress?.slice(0,10))}…${escapeHTML(data.friendlyAddress?.slice(-8))}</p><button class="secondary" id="wallet-copy">Copy address</button><a class="secondary" href="${escapeHTML(data.explorerUrl)}" target="_blank" rel="noopener noreferrer">View on explorer ↗</a></div><div class="wallet-buttons"><button class="secondary" id="wallet-refresh">Refresh</button><button class="secondary" id="wallet-disconnect">Disconnect</button></div><p id="wallet-error" class="form-feedback" role="status">${data.balanceError?escapeHTML(data.balanceError):data.activityError?escapeHTML(data.activityError):data.networkMatches===false?'Reconnect on the selected network to view activity.':''}</p><div class="section-label"><h2>Recent activity</h2></div><div id="wallet-history">${data.transactions?data.transactions.map(t=>`<div class="history-row"><span>${t.storageConsumed?'Received · used for storage fees':t.direction==='received'?'Received':t.direction==='sent'?'Sent':'Network activity'}<small>${t.timestamp?escapeHTML(formatDate(t.timestamp)):'Time unavailable'}</small></span><strong>${p.settings.hideBalance?'••••':escapeHTML(t.amount)} TON<small>Fee ${escapeHTML(t.fee)} TON</small></strong></div>`).join('')||'<p class="practice-note">No recent transactions.</p>':data.activityError?'<p class="practice-note">Recent activity is unavailable. Try Refresh or view your wallet on the explorer.</p>':'<p class="practice-note">Loading activity…</p>'}</div><p class="footnote">tPRU are separate from wallet assets.<br>Your wallet stays in your control.</p>`;
    const main=$('#wallet-panel .wallet-balance'),addressCard=$('#wallet-panel .wallet-address'),actions=$('#wallet-panel .wallet-primary-actions');
    main.classList.add('wallet-main-card');
    const top=document.createElement('div');top.className='wallet-card-heading';top.append(main.querySelector('.kicker'),$('#wallet-disconnect'));main.prepend(top);
    addressCard.querySelector('.account-tag').remove();addressCard.className='wallet-inline-address';$('#wallet-copy').textContent='Copy';addressCard.querySelector('a').textContent='↗';addressCard.querySelector('a').setAttribute('aria-label','View wallet on explorer');main.insertBefore(addressCard,actions);
    const refresh=$('#wallet-refresh');refresh.className='wallet-refresh-control';refresh.textContent='Refresh';const tools=$('#wallet-panel .wallet-buttons');tools.remove();const heading=$('#wallet .page-heading')||main;heading.querySelector('.wallet-refresh-control')?.remove();if(heading!==main)heading.append($('#wallet-network'));heading.append(refresh);refresh.textContent='⟳';refresh.setAttribute('aria-label','Refresh wallet');
    const assets=$('#wallet-panel .wallet-tpru');assets.className='wallet-assets';assets.innerHTML=`<div class="wallet-section-title"><h2>Assets</h2><small>2 tokens</small></div><div class="wallet-asset-list"><div class="wallet-asset-row"><span class="asset-symbol" aria-hidden="true">◇</span><div><strong>TON</strong><small>Toncoin · Native</small></div><div class="asset-value"><strong>${data.balance===undefined?'—':p.settings.hideBalance?'••••':formatTonBalance(data.balance)} TON</strong><small>${configuration().network==='testnet'?'Testnet':'Mainnet'}</small></div></div><div class="wallet-asset-row"><span class="asset-symbol points">P</span><div><strong>tPRU</strong><small class="conversion-note">Will convert to PRUVO</small></div><div class="asset-value"><strong>${p.settings.hideBalance?'••••':Number(p.points||0).toLocaleString('en-US')} tPRU</strong><small>Pre-TGE</small></div></div></div>`;
    const rewardSlot=document.createElement('div');rewardSlot.id='wallet-reward-slot';assets.before(rewardSlot);
    if(previousReward)rewardSlot.before(previousReward);
    main.querySelector('h2').insertAdjacentHTML('beforeend','<span class="toncoin-caption">Toncoin</span>');$('#wallet-send').textContent='↑ Send';$('#wallet-receive').textContent='↓ Receive';
    const activityTitle=$('#wallet-panel .section-label');activityTitle.classList.add('wallet-section-title');activityTitle.insertAdjacentHTML('beforeend',`<a href="${escapeHTML(data.explorerUrl)}" target="_blank" rel="noopener noreferrer">Explorer ↗</a>`);
    $('#wallet-history').querySelectorAll('.history-row').forEach((row,i)=>{const t=data.transactions[i],incoming=t.direction==='received';row.insertAdjacentHTML('afterbegin',`<span class="activity-symbol" aria-hidden="true">${incoming?'↙':'↗'}</span>`);const value=row.querySelector('strong');value.insertAdjacentText('afterbegin',incoming?'+':t.direction==='sent'?'-':'');});
    onRewards();
    $('#wallet-receive').onclick=()=>{sheet(`<h2>Receive TON</h2><p>TON ${escapeHTML(configuration().network)} address</p><p class="receive-address">${escapeHTML(data.friendlyAddress)}</p><button class="primary" id="receive-copy">Copy address</button>`);$('#receive-copy').onclick=async()=>{try{await navigator.clipboard.writeText(data.friendlyAddress);toast('Address copied.');}catch{toast('Select and copy the address above.');}};};
    $('#wallet-send').onclick=()=>{sheet(`<div class="send-ton-sheet"><h2>Send TON</h2><p>TON ${escapeHTML(configuration().network)} · Network fees apply</p><label for="send-address">Recipient address</label><input id="send-address" autocomplete="off" placeholder="TON address"><label for="send-amount">Amount in TON</label><input id="send-amount" inputmode="decimal" placeholder="0.00"><p id="send-error" role="alert"></p><button class="primary" id="send-confirm">Continue in wallet</button></div>`);$('#send-confirm').onclick=async ev=>{const button=ev.currentTarget;button.disabled=true;try{const address=$('#send-address').value.trim(),amount=$('#send-amount').value.trim();if(!/^(?:[EU0k][Qf][A-Za-z0-9_-]{46}|-?\d+:[a-fA-F0-9]{64})$/.test(address))throw Error('Enter a valid TON address.');if(!/^\d+(\.\d{1,9})?$/.test(amount)||Number(amount)<=0||data.balance===undefined||Number(amount)>Number(data.balance))throw Error('Enter an amount within your wallet balance. Leave TON for network fees.');const client=await loadSdk();await client.connectionRestored;if(!client.connected||client.account.address!==data.address||client.account.chain!==configuration().chain)throw Error('Reconnect this wallet before sending.');const [whole,decimal='']=amount.split('.');const nano=BigInt(whole)*1000000000n+BigInt(decimal.padEnd(9,'0'));await client.sendTransaction({validUntil:Math.floor(Date.now()/1000)+300,network:configuration().chain,from:data.address,messages:[{address,amount:nano.toString(),payload:'te6cckEBAQEADwAAGgAAAABQUlVWTyBBUFDQJXZJ'}]});close();toast('Submitted to wallet. Check recent activity for confirmation.');await show();}catch(err){const feedback=$('#send-error');if(feedback)feedback.textContent=err.message;}finally{if(button.isConnected)button.disabled=false;}};};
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
    if(!$('#wallet-panel').children.length)$('#wallet-panel').innerHTML='<p class="practice-note">Loading your wallet…</p>';
    try{
      let data=await api('/wallet');if(sequence!==request||!profile())return;
      if(data.connected&&data.networkMatches){
        const [balance,activity]=await Promise.allSettled([api('/wallet/balance'),api('/wallet/activity')]);
        if(sequence!==request||!profile())return;
        if(activity.status==='fulfilled')data={...data,...activity.value};
        if(balance.status==='fulfilled')data={...data,...balance.value,transactions:data.transactions};
        else data={...data,balanceError:'Balance unavailable. Tap Refresh to try again.'};
        if(activity.status==='rejected')data={...data,activityError:'Recent transactions are temporarily unavailable. Your balance is still available.'};
      }
      linked=data;paint(data);
    }catch(e){if(sequence===request){$('#wallet-panel').innerHTML=`<p class="error-copy">${escapeHTML(e.message)}</p><button class="secondary" id="wallet-retry">Retry</button>`;$('#wallet-retry').onclick=show;}}
  }
  function reset(){++request;++connection;pendingProof=null;verifying=false;setBusy(false);linked=null;if(sdk?.connected)sdk.disconnect().catch(()=>{});}
  return {show,reset};
}
