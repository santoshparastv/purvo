const sdkURL='https://sad.adsgram.ai/js/sad.min.js';
let loading;
export function loadAdsgram(){
  if(window.Adsgram?.init)return Promise.resolve(window.Adsgram);
  if(loading)return loading;
  loading=new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src=sdkURL;script.async=true;script.referrerPolicy='no-referrer';
    const timer=setTimeout(fail,12000);
    function fail(){clearTimeout(timer);script.remove();loading=null;reject(new Error('The ad could not load. Please retry.'));}
    script.onerror=fail;
    script.onload=()=>{clearTimeout(timer);if(window.Adsgram?.init)resolve(window.Adsgram);else fail();};
    document.head.append(script);
  });
  return loading;
}

export function watchRewardedAd({session,api,sheet,close,setCleanup,isCurrent,afterAd=()=>{},loadSDK=loadAdsgram,timeoutMs=120000}){
  return new Promise((resolve,reject)=>{
    let stopped=false,controller,timeout,rewarded=false,confirming=false,ownsSheet=true;
    const listeners=[];
    function cleanup(){
      if(stopped)return;stopped=true;clearTimeout(timeout);setCleanup(null);
      for(const [event,fn] of listeners)controller?.removeEventListener(event,fn);
      try{controller?.destroy();}catch{}
      window.removeEventListener('popstate',cancel);afterAd();
    }
    function fail(message){if(stopped)return;cleanup();if(ownsSheet)close();reject(new Error(message));}
    function cancel(){fail('Ad closed. Your reward is still waiting to be claimed.');}
    function completed(){if(stopped)return;cleanup();if(ownsSheet)close();resolve(session);}
    async function confirm(){
      if(stopped||confirming)return;
      if(!isCurrent())return cancel();
      confirming=true;
      const button=document.querySelector('#retry-ad-confirm');if(button)button.disabled=true;
      try{
        const result=await api('/spin/ad/complete',{id:session.id,completed:true});
        if(stopped)return;
        if(!isCurrent())return cancel();
        if(result.complete!==true)throw Error('Completion is pending.');
        completed();
      }catch{
        if(stopped)return;
        setCleanup(null);ownsSheet=true;
        sheet('<h2>Your ad is complete.</h2><p>We could not confirm your ad. Retry without watching another ad.</p><button class="primary" id="retry-ad-confirm">Retry confirmation</button><button class="secondary" id="ad-back">← Back to spins</button>');
        setCleanup(cancel);document.querySelector('#retry-ad-confirm').onclick=confirm;document.querySelector('#ad-back').onclick=cancel;
      }finally{confirming=false;if(button?.isConnected)button.disabled=false;}
    }
    sheet('<span class="kicker">ADVERTISEMENT</span><h2>Loading your ad.</h2><p>Finish the ad to claim your reward.</p><button class="secondary" id="ad-back">← Back to spins</button>');
    setCleanup(cancel);document.querySelector('#ad-back').onclick=cancel;
    window.addEventListener('popstate',cancel);
    (async()=>{
      try{
        const sdk=await loadSDK();if(stopped)return;if(!isCurrent())return cancel();
        controller=sdk.init({blockId:session.blockId,debug:false,debugConsole:false});
        const listen=(event,fn)=>{controller.addEventListener(event,fn);listeners.push([event,fn]);};
        listen('onReward',()=>rewarded=true);
        listen('onSkip',()=>fail('Ad closed before completion. Your reward is still waiting to be claimed.'));
        for(const event of ['onError','onBannerNotFound','onNonStopShow','onTooLongSession'])listen(event,()=>fail('Ads are unavailable right now. Your reward is still waiting to be claimed. Please try again later.'));
        setCleanup(null);ownsSheet=false;close();setCleanup(cancel);
        timeout=setTimeout(()=>fail('The ad did not finish. Your reward is still waiting to be claimed. Please retry.'),timeoutMs);
        const result=await controller.show();if(stopped)return;clearTimeout(timeout);
        if(!rewarded||result?.done!==true||result?.error!==false)return fail('The ad was not completed. Your reward is still waiting to be claimed.');
        await confirm();
      }catch{fail('Ads are unavailable right now. Your reward is still waiting to be claimed. Please try again later.');}
    })();
  });
}
