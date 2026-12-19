const date=(t,year=false)=>new Date(t).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:year?'numeric':undefined,timeZone:'UTC'});
const $=s=>document.querySelector(s);
const picture=k=>k==='friend'?'/friends-gift.png':'/christmas-gift.png';
const amount=b=>b.amount+' '+(b.kind==='friend'?'tPRU':'TON');
export function createSeason({api,tab,sheet,close,toast,escapeHTML:esc,render,profile,showSocialTask}){
 let state,request=0,timeout;
 const name=k=>k==='cycle'?'Day '+state.days+' box':k==='bonus'?esc(state.bonusTitle):'Referral box';
 const host=$('#winter-content');
 document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&profile()?.onboarded&&!$('#sheet').open&&(!$('#christmas').hidden||!$('#home').hidden))refresh();
 });
 function reset(){
  request++;clearTimeout(timeout);state=null;
  for(const b of document.querySelectorAll('.snow-banner,.profile-boxes'))b.hidden=true;
  host.replaceChildren();
 }
 async function fetchState(action='',data){
  clearTimeout(timeout);
  const id=++request;
  const next=await api('/christmas'+(action?'/'+action:''),data);
  if(id!==request||!profile())return false;
  state=next;paint();return true;
 }
 function refresh(now=false){
  clearTimeout(timeout);
  timeout=setTimeout(()=>fetchState().catch(e=>{
   if(!$('#christmas').hidden){toast(e.message);host.innerHTML='<button class="secondary" data-w="retry">Retry</button>';}
  }),now?0:220);
 }
 function paint(){
  const s=state,ready=s.boxes.filter(b=>b.amount===null).length;
  const range=date(s.start)+' – '+date(s.end-1,true)+' · UTC';
  const paused=!s.registration&&!s.joined;
  const maximum=kind=>s.odds?.[kind].at(-1)[0];
  const label=s.phase==='closed'?'Closed':!s.active?range:paused?'Registration paused':!s.joined?s.days+' days · Up to '+maximum('cycle')+' TON':ready?ready+' to open':s.streak+' / '+s.days+' days complete';
  $('#christmas h1').textContent=s.title;
  for(const b of document.querySelectorAll('button.snow-banner')){
   b.hidden=s.phase==='closed'&&!s.joined;
   b.querySelector('strong').textContent=s.title;
   b.querySelector('.snow-label').textContent=label;
  }
  $('.profile-boxes').hidden=!s.joined;
  $('#my-boxes').textContent='My Boxes'+(ready?' ('+ready+')':'');
  const c=s.counts||{},tasks=[
   ['daily','Daily check-in',c.daily?1:0,1,'Check in'],
   ['spin','Daily spins',c.spin||0,s.spins,'Go to spins'],
   ['social','Social task',c.social?1:0,1,'Complete social task']
  ];
  const pending=tasks.filter(t=>t[2]<t[3]),next=pending[0];
  const row=([key,title,n,max])=>`<button class="winter-row" data-w="${key}" ${!s.active||!s.joined||n>=max?'disabled':''}><span>${title}</span><small>${n}/${max}</small><b>${n>=max?'✓':'›'}</b></button>`;
  const bonus=(key,title,desc,kind)=>`<button class="winter-row" data-w="${key}"><img src="${picture(kind)}" alt=""><span>${title}<small>${desc}</small></span>›</button>`;
  const days=s.streak||(!pending.length&&s.cycles?s.days:0);
  const message=s.phase==='closed'?'Challenge closed':!s.active?'Opens '+date(s.start)+' · 00:00 UTC':paused?'Registration paused':!s.repeat&&s.cycles?'Challenge complete ✓':s.daysLeft<s.days-days?'Too few days left for another full streak. Bonus tasks remain open.':'Resets at 00:00 UTC';
  host.innerHTML=`<div class="snow-banner winter-hero"><span><strong>${s.odds?'Up to '+maximum('cycle')+' TON':s.days+'-day streak'}</strong><small>Day ${s.days} reward</small>
   <button data-w="odds">${s.odds?'View odds':'View rules'}</button></span><img alt="" src="/christmas-gift.png">
   <div class="winter-days">${Array.from({length:s.days},(_,i)=>`<b class="${i<days?'lit':''}">${i<days?'✓':i+1}</b>`).join('')}</div></div>
   <p class="winter-note">${s.preview?'Preview · No real payouts · ':''}${range}</p>
   ${s.notice?'<p class="winter-notice">'+esc(s.notice)+'</p>':''}
   ${ready?'<button class="primary" data-w="boxes">Open My Boxes ('+ready+')</button>':''}
   <h2>Today’s tasks <small>${3-pending.length}/3</small></h2>
   <div class="winter-list">${tasks.map(row).join('')}</div>
   ${!s.active||paused?'':!s.joined?'<button class="primary" data-w="join">Join challenge</button>':next?`<button class="primary" data-w="${next[0]}">${next[4]}</button>`:'<p>All done today ✓</p>'}
   <p class="winter-note">${message}</p>
   <h2>Bonus rewards</h2>
   ${bonus('partner',esc(s.bonusTitle),s.review==='pending'?'Under review':s.review==='approved'?(s.boxes.some(b=>b.kind==='bonus'&&b.amount===null)?'Approved · Claim now':'Claimed ✓'):s.review==='rejected'?'Rejected · Check your code':s.joined&&!s.partner?'Coming soon':s.odds?'Up to '+maximum('bonus')+' TON · One time':'One-time partner task','bonus')}
   ${s.referrals?bonus('refer','Refer & Earn','1 tPRU box per qualified friend','friend'):''}`;
 }
 function rules(){
  const odds=Object.entries(state.odds||{}).filter(([k])=>state.referrals||k!=='friend').map(([k,p])=>`<h3>${name(k)}</h3><p>${p.map(([n,w])=>amount({amount:n,kind:k})+' · '+w+'%').join('<br>')}</p>`).join('');
  sheet(`<h2>${esc(state.title)}</h2><p>Check in, spin ${state.spins} times and finish one social task each day for ${state.days} consecutive UTC days. Miss a day and your streak resets. ${state.repeat?'Each full streak earns a new box.':'One streak box per participant.'} Finish before ${date(state.end,true)}, 00:00 UTC.</p>${odds?'<p>Initial chances shown below. TON prizes are drawn without replacement, so chances change and prizes can run out.</p>'+odds:''}`);
 }
 function boxes(){
  if(!state)return;
  sheet('<h2>My Boxes</h2>'+(state.preview?'<p>Preview · No real payouts</p>':'')+(state.boxes.map(b=>`<button class="winter-row" data-box="${b.id}" ${b.amount===null?'':'disabled'}><img src="${picture(b.kind)}" alt=""><span>${name(b.kind)}</span>${b.amount===null?'Open ↗':amount(b)}</button>`).join('')||'<p>Your earned boxes will appear here.</p>'));
  for(const b of document.querySelectorAll('[data-box]'))b.onclick=()=>guard(b,async()=>{
   if(!await fetchState('open',{id:b.dataset.box}))return;
   const prize=state.boxes.find(v=>v.id===b.dataset.box);
   sheet(`<div class="winter-prize"><img src="${picture(prize.kind)}" alt=""><h2>+${amount(prize)}</h2><p>${state.preview?'Preview only':'Added to your rewards'}</p><button class="primary" id="winter-done">My Boxes</button></div>`,boxes);
   $('#winter-done').onclick=boxes;
   window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.('success');
   if(prize.kind==='friend')render((await api('/me')).profile);
  });
 }
 async function guard(button,fn){
  button.disabled=true;
  try{await fn();}catch(e){const note=$('#winter-error');if(note)note.textContent=e.message;else toast(e.message);}
  finally{button.disabled=false;}
 }
 function partner(){
  const s=state;
  const blocked=s.review==='pending'?'Under review':s.review==='approved'?(s.boxes.some(b=>b.kind==='bonus'&&b.amount===null)?'Approved · Claim now':'Claimed ✓'):!s.active?'Submissions unavailable':!s.joined?'Join the challenge first':!s.partner?'Partner signup coming soon':'';
  sheet(`<h2>${esc(s.bonusTitle)}</h2><p>${esc(s.instructions)} Only send the code. Never send identity documents here.</p>
   ${blocked?'<strong>'+blocked+'</strong>':`${s.url?'<a class="secondary" href="'+esc(s.url)+'" target="_blank" rel="noopener noreferrer">Partner signup ↗</a>':''}
   <form id="winter-code"><label>Invite code<input required maxlength="64" minlength="3" autocomplete="off" name="code" placeholder="Enter invite code"></label><button class="primary">Submit for review</button></form><p role="alert" id="winter-error"></p>`}`);
  if(s.review==='approved'&&s.boxes.some(b=>b.kind==='bonus'&&b.amount===null)){
   $('#sheet-content').insertAdjacentHTML('beforeend','<button class="primary" id="claim-bonus">Claim mystery box</button>');
   $('#claim-bonus').onclick=()=>{boxes();$('#sheet-content [data-box="'+s.boxes.find(b=>b.kind==='bonus').id+'"]')?.click();};
  }
  const f=$('#winter-code');
  if(f)f.onsubmit=e=>{e.preventDefault();guard(f.querySelector('button'),async()=>{
   if(await fetchState('submit',{code:f.elements.code.value}))partner();
  });};
 }
 function social(){
  const t=state.task;
  if(!t)return tab('tasks');
  if(t.inviteRequired||!profile().completedSocialTaskIds?.includes(t.id))return showSocialTask(t);
  sheet(`<h2>${esc(t.title)}</h2><p>${esc(t.description)}</p><p>Repeat this action for today’s streak. No extra tPRU is issued.</p><button id="winter-visit" class="secondary">Open task ↗</button><button id="winter-confirm" class="primary" ${state.visited?'':'disabled'}>Confirm daily action</button><p id="winter-error" role="alert"></p>`);
  $('#winter-visit').onclick=e=>guard(e.target,async()=>{
   const tg=window.Telegram?.WebApp;
   if(t.url.startsWith('https://t.me/')&&tg?.openTelegramLink)tg.openTelegramLink(t.url);
   else if(tg?.openLink)tg.openLink(t.url);
   else window.open(t.url,'_blank','noopener,noreferrer');
   if(await fetchState('visit',{task:t.id}))social();
  });
  $('#winter-confirm').onclick=e=>guard(e.target,async()=>{if(await fetchState('confirm',{task:t.id}))close();});
 }
 const actions={retry:()=>refresh(true),boxes,partner,odds:rules,join:()=>fetchState('join',{}),
  daily:()=>$('#daily').click(),spin:()=>tab('spin'),social,refer:()=>{
   sheet('<h2>Refer & Earn</h2><p>After joining, invite a new friend. They must finish their profile, check in, spin '+state.spins+' times and complete a social task before the challenge ends. Earn one tPRU box per qualified friend.</p><button class="primary" id="winter-invite">Go to Frens</button>');
   $('#winter-invite').onclick=()=>{close();tab('frens');};
  }};
 host.onclick=e=>{const b=e.target.closest('[data-w]');if(b)guard(b,actions[b.dataset.w]);};
 $('#my-boxes').onclick=$('.profile-boxes').onclick=e=>guard(e.currentTarget,async()=>{if(await fetchState())boxes();});
 return {refresh,reset};
}
