import {watchRewardedAd} from './rewarded-ad.js';
export function createSpinAdController({api,sheet,close,setCleanup,afterAd}){
  return {async watch(isCurrent=()=>true){
    const session=await api('/spin/ad/start',{});
    if(!isCurrent())throw new Error('Ad cancelled. Return to spins to continue.');
    if(session.complete)return session;
    if(session.kind==='adsgram')return watchRewardedAd({session,api,sheet,close,setCleanup,isCurrent,afterAd});
    return new Promise((resolve,reject)=>{
      let stopped=false,inFlight=null,starting=false,sequence=0,complete=false,interval;
      sheet(`<span class="kicker">ADVERTISEMENT · PRUVO</span><h2>Claim your reward.</h2><p>Your ad starts automatically. Watch 30 seconds to claim your spin reward.</p><video id="spin-ad-video" class="spin-ad-video" playsinline muted preload="auto" disablepictureinpicture aria-label="PRUVO promotional video"><source src="/ads/pruvo-promo.mp4" type="video/mp4"></video><div class="ad-progress" aria-hidden="true"><span id="ad-progress-fill"></span></div><p id="ad-status" role="status">Starting your ad…</p><button class="secondary" id="ad-play" hidden>Resume ad ▶</button><button class="secondary" id="ad-exit">← Back to spins</button>`);
      const video=document.querySelector('#spin-ad-video'),play=document.querySelector('#ad-play'),status=document.querySelector('#ad-status');
      video.muted=true;video.playsInline=true;
      const cleanup=()=>{if(stopped)return;stopped=true;clearInterval(interval);document.removeEventListener('visibilitychange',visibility);video.pause();video.removeAttribute('src');video.querySelector('source')?.remove();video.load();setCleanup(null);};
      const cancel=()=>{cleanup();reject(new Error('Ad closed. Finish a 30-second ad to claim your reward.'));};
      setCleanup(cancel);
      const fail=message=>{if(stopped)return;cleanup();close();reject(new Error(message));};
      async function update(playing){
        if(stopped||complete)return;
        if(inFlight)return inFlight;
        inFlight=(async()=>{
          try{
            const data=await api('/spin/ad/progress',{id:session.id,sequence:sequence++,position:video.currentTime,playing});
            if(stopped)return;
            document.querySelector('#ad-progress-fill').style.width=`${data.watchedSeconds/30*100}%`;
            status.textContent=`${Math.max(0,Math.ceil(30-data.watchedSeconds))} seconds left · spin ${session.slot} of 5`;
            if(data.complete){complete=true;cleanup();close();resolve(session);}
            else if(video.ended)fail('Playback could not be confirmed. Go back and watch the ad again.');
          }catch(error){fail(error.message);}finally{inFlight=null;}
        })();
        return inFlight;
      }
      function visibility(){if(document.hidden){video.pause();update(false);}}
      document.addEventListener('visibilitychange',visibility);
      async function startPlayback(){
        if(starting||stopped)return;starting=true;play.disabled=true;
        try{
          if(inFlight)await inFlight;
          // Establish position zero before playback so all 30 seconds can be credited.
          await update(true);if(stopped)return;
          await video.play();if(stopped){video.pause();return;}
          play.textContent='Pause ad Ⅱ';play.hidden=false;
        }catch{if(!stopped){status.textContent='Your browser needs one tap to play. Tap Resume ad.';play.textContent='Resume ad ▶';play.hidden=false;}}
        finally{starting=false;play.disabled=false;}
      }
      play.onclick=async()=>{if(!video.paused){video.pause();await update(false);}else await startPlayback();};
      video.onpause=()=>{if(!stopped&&!complete){play.textContent='Resume ad ▶';play.hidden=false;update(false);}};
      video.onended=()=>update(false);
      video.onerror=()=>fail('The ad could not load. Go back and retry. Your reward is still waiting to be claimed.');
      video.onratechange=()=>{if(video.playbackRate!==1)fail('Use normal playback speed to unlock your spin.');};
      interval=setInterval(()=>{if(!video.isConnected){cancel();return;}if(!starting)update(!video.paused&&!document.hidden&&video.readyState>=3);},1000);
      document.querySelector('#ad-exit').onclick=close;
      startPlayback();
    });
  }};
}
