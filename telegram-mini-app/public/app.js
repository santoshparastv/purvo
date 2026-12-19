import {createSeason} from '/season.js';
import {createMarketController} from '/market-ui.js';
import {watchUsername} from '/username.js';
import {createWalletController} from '/wallet.js';
import {createBountyController} from '/bounty.js';
import {createSpinAdController} from '/spin-ad.js';
import {createPrivacyController} from '/privacy.js';
const $ = selector => document.querySelector(selector);
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let config = null, profile = null, busy = false, timer = null, view = 0, booting = false, activeQuestion = null;
let onboardingShown=false, currentPage="home", sheetBack=()=>close(), sheetCleanup=null;
let previousFocus = null, selectedQuest = null, taskFilter = 'all', rankPeriod = 'all', rankMode = 'points', rankRequest = 0;
let telegramBackBound=false, sessionEpoch=0;
let balanceEntranceDone=false, balanceEntranceTimer=null;
let dailyClockOffset=0, dailyResetFetching=false, dailyResetRetryAt=0;
const avatars = {spark:'✦',diamond:'◇',heart:'♡',orbit:'◎'};
const winter=createSeason({api,tab,sheet,close,toast,escapeHTML,render,profile:()=>profile,showSocialTask});
const privacyController=createPrivacyController(syncTelegramBack);
let signedOutFlag=false; try { signedOutFlag=sessionStorage.getItem('pruvo-signed-out')==='yes'; } catch {}

async function api(path, data) {
  const epoch=sessionEpoch;
  let response;
  try {
    response = await fetch('/api' + path, {
      method: data === undefined ? 'GET' : 'POST', credentials: 'same-origin',
      headers: data === undefined ? {} : {'Content-Type': 'application/json'},
      body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(path.startsWith('/wallet')?25000:12000)
    });
  } catch { throw new Error('Connection interrupted. Your saved progress is safe. Please retry.'); }
  let payload;try{payload=await response.json();}catch{throw new Error('PRUVO is temporarily unavailable. Please retry shortly.');}
  if(epoch!==sessionEpoch)throw new Error("Your session changed. Please try again.");
  if (!response.ok) { const error = new Error(payload.error || 'Please try again.'); error.status = response.status; throw error; }
  return payload;
}
function toast(text) {
  $('#toast').textContent = text; $('#toast').classList.add('show');
  clearTimeout(toast.id); toast.id = setTimeout(() => $('#toast').classList.remove('show'), 3500);
}
function render(p = profile) {
  if (!p || signedOutFlag) return;
  profile = p;
  if(Number.isFinite(p.serverNow))dailyClockOffset=p.serverNow-Date.now();
  if(p.rewardRules){
    for(const q of config?.quests||[]) q.reward=p.rewardRules.taskRewards[q.id]??q.reward;
    if(config?.quest) config.quest.reward=p.rewardRules.taskRewards[config.quest.id]??config.quest.reward;
    $('#streak-seven strong').textContent='+'+p.rewardRules.streak7.toLocaleString()+' tPRU';
    $('#streak-thirty strong').textContent='+'+p.rewardRules.streak30.toLocaleString()+' tPRU';
  }
  applyPreferences();
  $('#balance').textContent = pointsText(p.points); $('#username').textContent = p.displayName;

  $('#passed').textContent = `${(p.completedSocialTaskIds?.length||0)+Number(!!p.dailyClaimed)+Number((p.spinsToday||0)>=5)} / ${(p.socialTaskCount||0)+2}`;
  $('#daily').disabled = p.dailyClaimed || busy;
  $('#daily').innerHTML = p.dailyClaimed ? 'Daily tPRU claimed <span>✓</span>' : `Claim daily tPRU <span>+${p.rewardRules?.daily??100} ↗</span>`;
  $('#task-daily-claim').disabled=p.dailyClaimed||busy;
  $('#task-daily-status').textContent=p.dailyClaimed?'Claimed · Come back tomorrow':`Claim +${p.rewardRules?.daily??100} tPRU and build your streak`;
  $('#daily-note').textContent='';
  updateDailyCountdown();

  if(p.onboarded){refreshChallengeInterest();winter.refresh();}
  renderMemberBadge(p);
  $('#referrals').textContent = p.referrals; $('#referral-points').textContent = pointsText(p.referralRewards?.totalPoints||0);
  renderReferralRewards(p.referralRewards);
  renderStreak(p.streak);
  $('#home-referral-bonus').textContent='+'+pointsText(p.referralRewards?.nextBonus||200);
  $('#referral-title').textContent = p.kind === 'sandbox' ? 'Sign in with Telegram to invite.' : 'Your team';
  renderAccount(); renderTasks(); renderSpin(); updateDailyCountdown();
  $('#referral-status').textContent = p.kind === 'sandbox' ? 'Referral rewards require Telegram sign-in.' : `${p.pendingReferrals} pending · ${p.referrals} qualified after profile completion.`;
}
function renderReferralRewards(rewards){
  if(!rewards)return;
  $('#referral-rate').textContent=rewards.ratePercent+'%';
  $('#referral-spin-bonus-total').textContent=pointsText(rewards.spinBonusPoints||0)+' tPRU';
  $('#referral-next-bonus').textContent=pointsText(rewards.nextBonus);
  $('#referral-bonus-total').textContent=pointsText(rewards.bonusPoints);
  $('#referral-share-total').textContent=pointsText(rewards.sharePoints);
  const next=rewards.tiers.find(t=>t.percent>rewards.ratePercent);
  $('#referral-progress').textContent=next?`${next.from-rewards.qualified} more qualified friends to unlock ${next.percent}% earning share.`:'Top tier unlocked: 10% earning share.';
  $('#referral-fractions').textContent=profile.settings.hideBalance?'Fractional tPRU accumulates automatically.':`${rewards.remainderHundredths}/100 of your next 1 tPRU share saved.`;
  $('#referral-tiers').innerHTML=rewards.tiers.map(t=>`<div class="reward-row ${t.percent===rewards.ratePercent?'current-tier':''}"><span>${t.to?`${t.from}–${t.to}`:t.from+'+'} friends</span><strong>${t.percent}%${t.percent===rewards.ratePercent?' · Your tier':''}</strong></div>`).join('');
  $('#referral-bonuses').innerHTML=rewards.bonuses.map(t=>`<div class="reward-row"><span>Friend ${t.from===t.to?'#'+t.from:t.to?`${t.from}–${t.to}`:t.from+'+'}</span><strong>+${pointsText(t.points)} tPRU</strong></div>`).join('');
}
function tab(name, update = true) {
  if(name==='quests')name='tasks';
  if(profile&&!profile.onboarded&&name!=='bounty'){showOnboarding();return;}
  if(profile&&!profile.onboarded&&name==='bounty'){$('#onboarding').hidden=true;$('main').hidden=false;}
  if (!['home', 'tasks', 'frens', 'profile', 'settings', 'spin', 'leaderboard','wallet','bounty','sponsored','rewards','roadmap','challenge','christmas'].includes(name)) name = 'home';
  document.querySelectorAll('.page').forEach(p => p.hidden = p.id !== name);
  document.querySelectorAll('nav button').forEach(b => {
    b.classList.toggle('selected', b.dataset.tab === (['spin','sponsored'].includes(name)?'tasks':name==='settings'?'profile':name==='christmas'?'home':name));
    if (b.dataset.tab === (['spin','sponsored'].includes(name)?'tasks':name==='settings'?'profile':name==='christmas'?'home':name)) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  if(profile&&name==='home'&&profile.onboarded)refreshChallengeInterest();
  if(profile&&name==='challenge')loadChallenge();
  if(profile&&name==='christmas')winter.refresh(true);
  if(profile&&name==='frens')loadTeam();
  if(profile&&name==='sponsored')marketController.tasks();
  if(profile&&name==='rewards')marketController.rewards();
  if (profile && name==='bounty')bountyController.show();
  if (profile && name==='wallet')walletController.show();
  if (profile && name==='settings') fillSettings();
  if (profile && name==='leaderboard') loadRanks();
  if (update && currentPage!==name) history.pushState({pruvo:true,from:currentPage}, '', '#' + name);
  currentPage=name;
  if(name==='home')playBalanceEntrance();
  if(name==='profile'&&profile?.onboarded)playProfileEntrance();
  syncTelegramBack();
  window.scrollTo({top: 0, behavior: 'instant'});
}
function goBack(fallback='home') {
  if(privacyController.isOpen()){privacyController.close();return;}
  if($('#sheet').open){sheetBack();return;}
  if(profile&&!profile.onboarded){showOnboarding();return;}
  if(history.state?.pruvo)history.back();else{tab(fallback,false);history.replaceState(null,'','#'+fallback);}
}
function syncTelegramBack(){
  const b=window.Telegram?.WebApp?.BackButton;if(!b)return;
  if(privacyController.isOpen()||$('#sheet').open||currentPage!=='home'||(profile&&!profile.onboarded))b.show();else b.hide();
}
function stopTimer() { clearInterval(timer); timer = null; activeQuestion = null; }
function sheet(markup,back=close) {
  if(sheetCleanup){const clean=sheetCleanup;sheetCleanup=null;clean();}
  sheetBack=back;$("#sheet-back").textContent="← Back";
  stopTimer(); view++;
  if (!$('#sheet').open) previousFocus = document.activeElement;
  $('#sheet-content').innerHTML = markup;
  if (!$('#sheet').open) $('#sheet').showModal();
  syncTelegramBack();
  return view;
}
function close() { if(sheetCleanup){const clean=sheetCleanup;sheetCleanup=null;clean();}stopTimer(); view++; $('#sheet').close(); previousFocus?.focus();syncTelegramBack(); }
function message(title, text, icon = '◇') {
  sheet(`<span class="dialog-icon">${escapeHTML(icon)}</span><h2>${escapeHTML(title)}</h2><p>${escapeHTML(text)}</p><button class="primary center" id="ok">Got it</button>`);
  $('#ok').onclick = close;
}
function requireProfile() { if(profile&&!profile.onboarded){showOnboarding();return false;} if (profile) return true; toast('Sign-in is still loading. Use Retry if the connection failed.'); return false; }
async function daily() {
  if (!requireProfile() || busy || profile.dailyClaimed) return;
  busy = true; render();
  try { const d = await api('/daily', {}); render(d.profile); toast(d.awarded ? (d.streakBonus?`+${d.dailyReward} daily + ${d.streakBonus.toLocaleString()} streak bonus tPRU!`:`+${d.dailyReward} tPRU. Your streak is growing.`) : 'Today’s tPRU reward is already claimed.'); }
  catch (e) { toast(e.message); } finally { busy = false; render(); }
}
const walletController=createWalletController({api,toast,sheet,close,profile:()=>profile,configuration:()=>config.wallet,escapeHTML,formatDate,onRewards:()=>{if(!(config?.tonWithdrawals||config?.withdrawalPilot))return;let root=document.querySelector('#ton-reward');if(!root){root=document.createElement('div');root.id='ton-reward';const anchor=document.querySelector('#wallet-reward-slot');if(anchor)anchor.before(root);else document.querySelector('#wallet-panel').append(root);}marketController.tonReward();}});
function wallet() { if(requireProfile())tab('wallet'); }
function learn(index = 0) {
  if (!requireProfile()) return;
  const q = selectedQuest || config.quest, l = q.lessons[index];
  selectedQuest=q;
  const completed=profile.completedQuestIds.includes(q.id);
  sheet(`<div class="story-dots">${q.lessons.map((_, i) => `<span class="${i <= index ? 'on' : ''}"></span>`).join('')}</div><span class="story-number">LEARN ${index + 1} / ${q.lessons.length}</span><span class="dialog-icon">${['◇','◈','◎'][index]}</span><h2>${escapeHTML(l.title)}</h2><p>${escapeHTML(l.text)}</p><p class="dialog-note">Read these cards at your own pace. The optional tPRU task has ${q.count} questions and ${q.seconds} seconds per question. Pass ${q.pass} to earn ${q.reward} tPRU once. Up to ${q.attemptsPerDay} attempts per UTC day. Closing a started task does not pause its timer.</p><button class="primary" id="lesson-next">${index === q.lessons.length - 1 ? (completed ? 'Finish review' : 'Start or resume task') : 'Next card'} <span>↗</span></button>`);
  sheetBack=()=>index>0?learn(index-1):close();
  $('#lesson-next').onclick = () => index < q.lessons.length - 1 ? learn(index + 1) : completed ? close() : startQuiz();
}
async function startQuiz() {
  if (busy) return;
  busy = true; const currentView = view, b = $('#lesson-next'); if (b) b.disabled = true;
  try { const d = await api('/tasks/start', {questId:selectedQuest.id}); if (view === currentView) showQuestion(d); }
  catch (e) { toast(e.message); } finally { busy = false; if (b?.isConnected) b.disabled = false; render(); }
}
function showQuestion(data) {
  if (data.done) { render(data.profile); result(data); return; }
  selectedQuest=config.quests.find(q=>q.id===data.questId) || selectedQuest;
  const q = data.question;
  const currentView = sheet(`<div class="task-top"><span>QUESTION ${data.index + 1} / ${selectedQuest.count}</span><strong class="timer" id="timer">${selectedQuest.seconds}s</strong></div><div class="progress-line"><span id="timer-bar"></span></div><h2>${escapeHTML(q.text)}</h2><div class="answers">${q.options.map((o, i) => `<button data-answer="${i}">${escapeHTML(o)}</button>`).join('')}</div><p class="dialog-note">Back returns to lessons. The timer continues; submitted answers cannot be changed.</p><p id="task-error" class="error-copy" role="status"></p><button class="secondary" id="answer-retry" hidden>Retry saving answer</button><button class="secondary" id="task-back" hidden>Back to lessons</button>`);
  const offset = data.serverNow - Date.now(); let sent = false, lastAnswer = null;
  activeQuestion = data;
  sheetBack=()=>learn(selectedQuest.lessons.length-1);$('#sheet-back').textContent='← Lessons';
  const submit = async answer => {
    if (sent || view !== currentView) return;
    sent = true; lastAnswer = answer; clearInterval(timer);
    document.querySelectorAll('[data-answer]').forEach(b => b.disabled = true); $('#answer-retry').hidden = true;
    try {
      const next = await api('/tasks/answer', {id: data.id, index: data.index, answer});
      if (next.profile) render(next.profile);
      if (view === currentView) showQuestion(next);
    } catch (e) {
      if (view !== currentView) return;
      sent = false; $('#task-error').textContent = e.message;
      $('#answer-retry').hidden = [401, 404, 409].includes(e.status);
      $('#task-back').hidden = false;
    }
  };
  document.querySelectorAll('[data-answer]').forEach(b => b.onclick = () => submit(Number(b.dataset.answer)));
  $('#answer-retry').onclick = () => submit(lastAnswer); $('#task-back').onclick = () => learn();
  const tick = () => {
    if (view !== currentView) return;
    const left = Math.max(0, data.deadline - (Date.now() + offset));
    $('#timer').textContent = Math.ceil(left / 1000) + 's'; $('#timer').classList.toggle('urgent', left < 3000);
    $('#timer-bar').style.width = Math.min(100, left / (selectedQuest.seconds * 10)) + '%';
    if (!left) submit(-1);
  };
  timer = setInterval(tick, 100); tick();
}
function result(d) {
  sheet(`<span class="dialog-icon">${d.passed ? '✦' : '↻'}</span><h2>${d.passed ? 'A little smarter.' : 'Keep that curiosity.'}</h2><div class="result-score">${d.correct}<span style="color:#666"> / ${selectedQuest.count}</span></div><p>${d.passed ? `Your task reward is recorded: ${d.reward??selectedQuest.reward} tPRU.` : 'Pass at least three questions to earn tPRU. Review the lessons before trying again.'}</p><button class="primary center" id="task-done">${d.passed ? 'Back to tasks' : 'Review lessons'}</button>`);
  $('#task-done').onclick = () => { if (d.passed) { close(); tab('tasks'); } else learn(); };
}
async function referralInvite() { if (profile?.kind !== 'telegram' || !config.botUsername) throw new Error('Invite links unlock in Telegram.'); return api('/referrals/invite'); }
async function showHistory() {
  if (!requireProfile()) return;
  const currentView = sheet('<h2>Your tPRU activity.</h2><p>Loading saved activity…</p>');
  try {
    const {entries} = await api('/history'); if (view !== currentView) return;
    const names = {christmas:'Christmas referral box',welcome: 'Welcome tPRU', daily: 'Daily claim', streak:'Streak bonus', quest: 'Learning task', social:'Social task', referral: 'Referral bonus', referral_share:'Friend earning share', referral_spin_daily:'Daily team spin bonus', spin:'Daily spin',campaign:'Sponsored task',redemption:'Reward reserved',refund:'Reward refund'};
    sheet(`<h2>Your tPRU activity.</h2><p>Your latest 50 transactions. Every completed task adds to your journey.</p>${entries.map(e => `<div class="history-row"><span>${escapeHTML(names[e.type] || e.type)}<small>${escapeHTML(formatDate(e.createdAt))}</small></span><strong>${e.points<0?'−':'+'}${pointsText(Math.abs(e.points))}</strong></div>`).join('')}`);
  } catch (e) { if (view === currentView) message('Could not load history.', e.message); }
}
async function loadTelegram() {
  if (!window.Telegram?.WebApp) await new Promise((resolve, reject) => {
    const s = document.createElement('script'); s.src = 'https://telegram.org/js/telegram-web-app.js';
    const timeout = setTimeout(() => reject(new Error('Telegram loading timed out. Retry.')), 10000);
    s.onload = () => { clearTimeout(timeout); resolve(); };
    s.onerror = () => { clearTimeout(timeout); reject(new Error('Telegram could not load. Reopen the Mini App.')); };
    document.head.append(s);
  });
  const tg = window.Telegram?.WebApp; tg?.ready(); tg?.expand();
  if(tg?.BackButton&&!telegramBackBound){telegramBackBound=true;tg.BackButton.onClick(()=>{if(privacyController.isOpen())privacyController.close();else if($('#sheet').open)sheetBack();else if(profile&&!profile.onboarded&&!$('#onboarding').hidden)$('#identity-back')?.click();else goBack();});}
  if(tg?.initDataUnsafe?.start_param==='privacy')privacyController.open();syncTelegramBack();return tg;
}
function connection(text) {
  const box = $('#connection'); box.hidden = false; box.replaceChildren(document.createTextNode(text + ' '));
  const b = document.createElement('button'); b.textContent = 'Retry'; b.onclick = boot; box.append(b);
}
async function boot() {
  if (booting) return; booting = true;
  try {
    const [loadedConfig, loadedSession] = await Promise.all([api('/config'), signedOutFlag ? Promise.resolve(null) : api('/me').catch(e=>{if(e.status===401)return null;throw e;})]);
    config = loadedConfig;if(config.withdrawalPilot&&!document.querySelector('#pilot-banner')){const banner=document.createElement('div');banner.id='pilot-banner';banner.className='practice-note';banner.textContent=config.wallet.network==='mainnet'?'LOCAL MAINNET TEST · REAL TON · One 0.02 TON payment':'LOCAL TESTNET PILOT · Sample qualification · Test TON only';banner.style.cssText='padding:12px;text-align:center;background:#e6f5bc;color:#17230b;position:relative;z-index:100';document.body.prepend(banner);} if(config.telegramEnabled)await loadTelegram(); if(signedOutFlag){showSignedOut();return;} let current=loadedSession;
    if (!current) {
      if (signedOutFlag || profile) { showSignedOut(); return; }
      if (config.sandbox) current = await api('/auth/sandbox', {});
      else if (config.telegramEnabled) {
        const tg = window.Telegram?.WebApp; if (!tg?.initData) throw new Error('Open PRUVO from its Telegram Mini App to sign in.');
        current = await api('/auth/telegram', {initData: tg.initData});
      } else throw new Error('Sign-in is currently unavailable. Please try again later.');
    }
    if(config.telegramEnabled&&window.Telegram?.WebApp?.initData){
      try{current=await api('/account/telegram-name',{initData:window.Telegram.WebApp.initData});}
      catch{/* Keep the existing session usable when signed launch data is expired. */}
    }
    render(current.profile); $('#connection').hidden=true; $('#signed-out').hidden=true;
    if(!profile.onboarded){showOnboarding();return;}
    $('#onboarding').hidden=true;$('main').hidden=false;$('nav').hidden=false;tab(location.hash.slice(1)||'home',false);
  } catch (e) { connection(e.message); if (!profile) $('#mode').textContent = 'OFFLINE'; }
  finally { booting = false; }
}
$('#sheet-back').onclick=()=>sheetBack();
document.querySelectorAll('[data-back]').forEach(b=>b.onclick=()=>goBack(b.dataset.back));
$('#close').onclick = close; $('#sheet').addEventListener('cancel', () => {if(sheetCleanup){const clean=sheetCleanup;sheetCleanup=null;clean();}stopTimer(); view++;syncTelegramBack(); });
$('#daily').onclick = daily;
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => tab(b.dataset.tab));
window.addEventListener('hashchange', () => {if($('#sheet').open)close();tab(location.hash.slice(1), false);});
document.querySelectorAll('[data-action]').forEach(b => b.onclick = () => ({
  wallet, learn: () => {selectedQuest=config?.quest;learn();},
  points: () => message('About tPRU.', 'tPRU is your PRUVO reward balance. Earn it through tasks, streaks and qualified referrals. Conversion into the future PRUVO token is planned; eligibility, rate and timing will be announced.'),
  about: () => message('Welcome to PRUVO.','Earn tPRU through tasks, daily activity and team rewards. View your progress, streaks and roadmap in the app.')
}[b.dataset.action])());
$('#invite').onclick = async event => {
  const button=event.currentTarget;if(button.disabled)return;button.disabled=true;
  try{
    const tg=window.Telegram?.WebApp;
    if(tg?.shareMessage&&tg.isVersionAtLeast?.('8.0')){
      try{const prepared=await api('/referrals/share',{});tg.shareMessage(prepared.id,sent=>{if(sent)toast('Invite shared.');});return;}
      catch{/* Older clients and temporary preparation failures use Telegram link sharing. */}
    }
    const {link,text}=await referralInvite();
    const url='https://t.me/share/url?url='+encodeURIComponent(link)+'&text='+encodeURIComponent(text);
    if(tg?.openTelegramLink)tg.openTelegramLink(url);
    else if(navigator.share)await navigator.share({title:'Join me on PRUVO',text,url:link});
    else{sheet(`<h2>Share your PRUVO invite.</h2><p>Your referral is included automatically.</p><a class="primary center" href="${escapeHTML(url)}" target="_blank" rel="noopener">Share in Telegram ↗</a>`);}
  }catch(e){if(e.name!=='AbortError')toast(e.message);}finally{button.disabled=false;}
};
$('#copy-link').onclick = async () => {
  try {const {link}=await referralInvite();try{await navigator.clipboard.writeText(link);toast('Invite link copied.');}catch{message('Your invite link',link,'♡');}}catch(e){toast(e.message);}
};
window.addEventListener('offline', () => connection('You are offline. Saved progress will be here when you reconnect.'));
window.addEventListener('online', () => { if (!activeQuestion) boot(); });
let profileRefreshInFlight=false;
setInterval(async () => {
  if (profileRefreshInFlight || !profile || !profile.onboarded || activeQuestion || document.hidden || busy || booting) return;
  profileRefreshInFlight=true;
  try { const d = await api('/me'); render(d.profile); $('#connection').hidden=true; if(location.hash==='#leaderboard')loadRanks(false); } catch (e) { if(e.status===401)showSignedOut();else connection(e.message); } finally { profileRefreshInFlight=false; }
}, 60000+Math.floor(Math.random()*15000));

function pointsText(value) { return profile?.settings.hideBalance ? '••••' : Number(value).toLocaleString(); }
function renderMemberBadge(p) {
  const el=$('#mode');
  const earned=(p.badges||[]).filter(b=>b.earned);
  const badge=earned.find(b=>b.id==='early-support')||earned[0];
  el.classList.toggle('has-member-badge',!!badge);
  el.classList.toggle('member-badge-gold',badge?.id==='early-support');
  el.classList.toggle('member-badge-silver',!!badge&&badge.id!=='early-support');
  if(!badge){el.textContent='MEMBER';el.removeAttribute('title');el.removeAttribute('aria-label');el.removeAttribute('role');return;}
  el.title=badge.name;el.setAttribute('aria-label',badge.name+' badge');el.setAttribute('role','img');
  el.innerHTML='<svg viewBox="0 0 80 80" fill="none" aria-hidden="true"><path d="M40 5 68 21v34L40 75 12 55V21Z" stroke="currentColor" stroke-width="2"/><path d="M40 11 63 24v28L40 68 17 52V24Z" stroke="currentColor" opacity=".35"/><circle cx="40" cy="39" r="19" stroke="currentColor" opacity=".55"/>'+(badge.id==='early-support'?'<path d="m40 20 5 13 14 6-14 5-5 14-5-14-14-5 14-6Z" fill="currentColor"/><circle cx="40" cy="39" r="4" fill="var(--surface)"/>':'<path d="m49 26-5 17-16 10 6-18Z" fill="currentColor"/><path d="m40 11 0 7m0 42v8M17 39h6m34 0h6" stroke="currentColor"/>')+'</svg>';
}
function avatarText(p) { return avatars[p.avatar] || [...(p.displayName || p.name || 'p').trim()][0].toUpperCase(); }
function formatDate(value, dateOnly=false) {
  return new Date(value).toLocaleString(undefined,{...(dateOnly?{year:'numeric',month:'short',day:'numeric'}:{}),timeZone:'UTC',...(dateOnly?{}:{timeZoneName:'short'})});
}
function applyPreferences() {
  const s=profile.settings, light=s.theme==='light'||(s.theme==='system'&&matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme=light?'light':'dark';
  document.documentElement.classList.toggle('reduce-motion',s.reduceMotion);
  $('meta[name="theme-color"]').content=light?'#f7f7f2':'#191b1a';
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change',()=>{if(profile)applyPreferences();});
function renderAccount() {
  const p=profile;
  document.querySelectorAll('[data-avatar]').forEach(e=>e.textContent=avatarText(p));
  $('#profile-name').textContent=p.displayName||'Member'; $('#profile-bio').textContent=p.bio||'';$('#profile-bio').hidden=!p.bio;
  $('#public-user-id').textContent=p.userId;
  $('#member-since').textContent='Joined '+formatDate(p.memberSince,true);
  $('#profile-points').textContent=pointsText(p.points);
  $('#profile-quests').textContent=`${p.completedQuestIds.length+(p.completedSocialTaskIds?.length||0)}/${p.questCount+(p.socialTaskCount||0)}`;
  const badges=p.badges||[];
  $('#badge-count').textContent=`${badges.filter(b=>b.earned).length} EARNED`;
  $('#badges').innerHTML=badges.map(b=>`<article class="badge edition-badge ${b.id==='early-support'?'badge-gold':'badge-silver'} ${b.earned?'earned':'unearned'}"><div class="badge-topline"><span>PRUVO · GENESIS</span><em>${b.earned?'✓ EARNED':'NOT EARNED'}</em></div><div class="badge-medal" aria-hidden="true"><svg viewBox="0 0 80 80" fill="none"><path d="M40 5 68 21v34L40 75 12 55V21Z" stroke="currentColor" stroke-width="1.2"/><path d="M40 11 63 24v28L40 68 17 52V24Z" stroke="currentColor" opacity=".35"/><circle cx="40" cy="39" r="19" stroke="currentColor" opacity=".55"/>${b.id==='early-support'?'<path d="m40 20 5 13 14 6-14 5-5 14-5-14-14-5 14-6Z" fill="currentColor"/><circle cx="40" cy="39" r="4" fill="var(--surface)"/>':'<path d="m49 26-5 17-16 10 6-18Z" fill="currentColor"/><path d="m40 11 0 7m0 42v8M17 39h6m34 0h6" stroke="currentColor"/>'}</svg></div><div class="badge-caption"><strong>${escapeHTML(b.name)}</strong><small>First ${b.limit.toLocaleString()} members</small></div><div class="badge-edition"><span>LIMITED EDITION</span><b>${b.earned?'#'+String(p.memberNumber).padStart(4,'0'):'—'}</b></div></article>`).join('')+'<div class="badge upcoming-badge"><span aria-hidden="true">＋</span><div><strong>The collection continues</strong><small>More badges coming soon</small></div><em>SOON</em></div>';
  $('#badge-note').textContent=p.badgePreview?'Guest account · membership allocation requires Telegram sign-in.':`Member #${p.memberNumber.toLocaleString()} · First 1,000 receive both badges. Allocation follows registration order.`;
  $('#app-version').textContent=config.version;
}

$('#task-daily-claim').onclick=()=>$('#daily').click();
function showSocialTask(task) {
  if(!requireProfile()||!task)return;
  const review=profile.socialReviews?.[task.id], gated=task.inviteRequired||!!review;
  const done=profile.completedSocialTaskIds?.includes(task.id);
  const started=profile.startedSocialTaskIds?.includes(task.id);
  const status=done?'claimed':review?.status||'new';
  const reward=Number(review?.reward??task.reward).toLocaleString('en-US');
  const label=gated?'Invite verification':'Social task';
  const open=`<button class="secondary task-link" id="social-open">Open task <span>↗</span></button>`;
  let content='';
  if(!gated){
    content=`${open}<p class="task-hint">Complete the action, then confirm here. This task uses self-confirmation.</p>
      <button class="primary" id="social-claim" ${done||!started?'disabled':''}>${done?'Completed ✓':'Confirm & claim'}</button>`;
  }else if(done){
    content='<p class="task-message">✓ Your invite code was verified. Reward claimed.</p>';
  }else if(status==='pending'){
    content=`<div class="task-message"><strong>Under review</strong><p>Your code has been submitted. Claim will appear here after approval.</p></div>
      <button class="secondary" id="review-refresh">Refresh status</button>`;
  }else if(status==='approved'){
    content=`<p class="task-message">✓ Approved · Invite code verified</p><button id="social-claim" class="primary">${review.credited?'Confirm verified progress':'Claim '+reward+' tPRU'}</button>`;
  }else{
    content=`${open}<form id="social-code-form">
      <label for="social-code">Your invite code</label>
      <input id="social-code" name="code" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Enter your invite code" minlength="3" maxlength="64" required>
      <p class="task-hint">${status==='rejected'?'Previous code rejected. Check your code and submit again.':review?.credited?'Admin approval required.':'Once approved, claim your reward here.'}</p>
      <button class="primary">Submit for review</button></form>`;
  }
  sheet(`<section class="task-action">
    <div class="task-meta"><span class="task-glyph" aria-hidden="true">${escapeHTML(task.icon)}</span><span>${label}</span></div>
    <h2>${escapeHTML(task.title)}</h2><p>${escapeHTML(task.description)}</p>
    <div class="task-payout"><span>${review?.credited||done?'Already credited':'One-time reward'}</span><strong>+${reward} tPRU</strong></div>
    ${review?.credited&&!done?'<p class="task-hint">Verify for challenge progress. Your previous reward stays in your balance.</p>':''}
    ${content}<p id="social-feedback" role="status"></p></section>`);
  const panel=$('.task-action'),feedback=$('#social-feedback');
  let checking=false;
  async function updateStatus(manual=false){
    if(checking||document.hidden||!panel.isConnected)return;
    checking=true;
    try{
      const result=await api('/me');
      if(!panel.isConnected||!$('#sheet').open)return;
      const fresh=result.profile.socialReviews?.[task.id];
      if((fresh?.status||'new')!==status||!!fresh?.credited!==!!review?.credited){
        render(result.profile);showSocialTask(task);
      }else if(manual)feedback.textContent='Still under review';
    }catch(e){if(manual)feedback.textContent=e.message;}
    finally{checking=false;}
  }
  if(gated&&!done){
    updateStatus();
    if(status==='pending'){
      $('#review-refresh').onclick=()=>updateStatus(true);
      const poll=setInterval(updateStatus,15000);
      sheetCleanup=()=>clearInterval(poll);
    }
  }
  const link=$('#social-open');
  if(link)link.onclick=async()=>{
    link.disabled=true;
    const tg=window.Telegram?.WebApp;
    try{
      if(task.url.startsWith('https://t.me/')&&tg?.openTelegramLink)tg.openTelegramLink(task.url);
      else if(tg?.openLink)tg.openLink(task.url);
      else window.open(task.url,'_blank','noopener,noreferrer');
      const result=await api('/social/start',{taskId:task.id});
      render(result.profile);
      if(!gated&&panel.isConnected)$('#social-claim').disabled=!!result.profile.completedSocialTaskIds?.includes(task.id);
    }catch(e){feedback.textContent=e.message;}finally{link.disabled=false;}
  };
  const form=$('#social-code-form');
  if(form)form.onsubmit=async e=>{
    e.preventDefault();
    const submit=form.querySelector('button');
    submit.disabled=true;
    try{
      const result=await api('/social/submit',{taskId:task.id,code:form.elements.code.value.trim()});
      render(result.profile);
      if(panel.isConnected&&$('#sheet').open)showSocialTask(task);
    }catch(e){feedback.textContent=e.message;submit.disabled=false;}
  };
  const claim=$('#social-claim');
  if(claim)claim.onclick=async()=>{
    claim.disabled=true;
    try{
      const result=await api('/social/claim',{taskId:task.id,confirmed:true});
      render(result.profile);
      if(panel.isConnected)close();
      toast(result.awarded?'+'+result.awarded+' tPRU claimed':'Verified · Reward already credited');
    }catch(e){feedback.textContent=e.message;claim.disabled=false;}
  };
}

function renderTasks() {
  if(!config||!profile)return;
  const completed=taskFilter==='completed',all=taskFilter==='all';
  const dailyDone=!!profile.dailyClaimed,spinDone=(profile.spinsToday||0)>=5;
  const total=(config.socialTasks||[]).length+2,done=(config.socialTasks||[]).filter(t=>profile.completedSocialTaskIds?.includes(t.id)).length+Number(dailyDone)+Number(spinDone);
  $('#task-progress-meter').max=total;$('#task-progress-meter').value=done;
  $('#task-progress-caption').textContent=done===total?'All caught up ✓':`${total-done} to complete ↗`;
  $('#task-daily-reward').textContent=dailyDone?'Claimed ✓':`+${pointsText(profile.rewardRules?.daily??100)} tPRU`;
  $('#task-daily-claim').classList.toggle('task-is-done',dailyDone);
  $('#task-daily-spin').classList.toggle('task-is-done',spinDone);
  $('#task-spin-prize').textContent=spinDone?'Completed ✓':`Up to ${pointsText(Math.max(...config.spinRewards.map(r=>r.points)))} tPRU`;

  const dailyVisible=all||taskFilter==='daily'||(completed&&(dailyDone||spinDone));
  $('#task-daily-group').hidden=!dailyVisible;
  $('#task-daily-claim').hidden=completed&&!dailyDone;
  $('#task-daily-spin').hidden=completed&&!spinDone;
  const social=(config.socialTasks||[]).filter(t=>!completed||profile.completedSocialTaskIds?.includes(t.id));
  $('#task-social-group').hidden=!((all||taskFilter==='social'||completed)&&social.length);
  $('#task-social-list').innerHTML=social.map(t=>{
    const done=profile.completedSocialTaskIds?.includes(t.id);
    const review=profile.socialReviews?.[t.id];
    const caption={pending:'Under review',approved:review?.credited?'Approved · Confirm progress':'Approved · Claim now',rejected:'Rejected · Resubmit code',new:'Invite code required'}[review?.status];
    return `<button class="task social-task ${done?'task-is-done':''}" data-social-task="${escapeHTML(t.id)}"><span class="task-icon">${escapeHTML(t.icon)}</span><span class="task-copy"><strong>${escapeHTML(t.title)}</strong><small>${done?'Completed · Reward claimed':caption||escapeHTML(t.description)}</small></span><span class="task-end"><strong>${done?'✓':review?.credited?'↗':'+'+(review?.reward??t.reward)}</strong><small>${done?'Completed':review?.credited?'Verify':'tPRU ↗'}</small></span></button>`;
  }).join('');
  document.querySelectorAll('[data-social-task]').forEach(b=>b.onclick=()=>showSocialTask(config.socialTasks.find(t=>t.id===b.dataset.socialTask)));
  $('#task-sponsor-soon').hidden=!all;
  document.querySelectorAll('[data-task-heading]').forEach(label=>label.hidden=!all);
  $('#task-empty').hidden=!(completed&&!dailyDone&&!spinDone&&!social.length);
}
document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{
  taskFilter=b.dataset.filter;document.querySelectorAll('[data-filter]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b));});renderTasks();
});
function renderSpin() {
  const p=profile,used=p.spinsToday||0,full=used>=5,pending=p.pendingSpin;
  const homeSpin=$('.home-spin-prompt');
  homeSpin.disabled=busy||full;
  $('#home-spin-title').textContent=full?'All 5 spins completed':'Take Spin';
  $('#home-spin-status').textContent=full?'New spins at 00:00 UTC':`${5-used} spins left today · Win up to ${Math.max(...config.spinRewards.map(r=>r.points))} tPRU`;
  $('#spin-wheel').querySelectorAll('.wheel-number').forEach((label,i)=>{label.textContent=config.spinRewards[i].points;});
  const rewardIndex=config.spinRewards.findIndex(r=>r.points===(pending?.reward??p.spinReward));
  $('#spin-wheel').style.transform=`rotate(${rewardIndex<0?0:-rewardIndex*72}deg)`;
  $('#spin-button').disabled=busy||full;
  $('#spin-button').innerHTML=busy?'Please wait…':full?'All 5 spins complete <span>✓</span>':pending?`Claim ${pointsText(pending.reward)} tPRU`:'Take Spin';
  $('#spin-center').disabled=busy||full;
  $('#spin-center').setAttribute('aria-label',busy?'Spin in progress':full?'All 5 spins complete':pending?`Claim ${pointsText(pending.reward)} tPRU`:'Take Spin');
  $('#spin-center small').textContent=busy?'PLEASE WAIT':full?'ALL DONE':pending?'CLAIM REWARD':'TAKE SPIN';
  $('#spin-task-status').textContent=full?'5 / 5 complete · resets tomorrow':`${used} / 5 used · ${used===0?'first spin free':'complete an ad for each extra spin'}`;
  $('#spin-result').textContent=pending?`${pointsText(pending.reward)} tPRU ready to claim${used>0?' · Watch an ad to collect':''}.`:used?`${used} / 5 spins · ${pointsText(p.spinPointsToday)} tPRU earned today.`:'Your first spin today is free.';
  $('#spin-note').textContent=full?`Next daily spins: ${formatDate(p.nextSpinAt??p.nextDailyAt)}. tPRU only.`:'Maximum 5 spins per UTC day. First spin free; spin first, then watch an ad to claim each of the next 4 rewards.';
  $('#spin-slots').innerHTML=Array.from({length:5},(_,i)=>`<div class="spin-slot ${i<used?'used':''}"><strong>${i<used?'✓':i+1}</strong><small>${i===0?'Free':'Ad'}</small></div>`).join('');
  $('#spin-odds').innerHTML=config.spinRewards.map(r=>`<div><strong>${r.points}</strong><small>${r.chance}% chance</small></div>`).join('');
}
const spinAdController=createSpinAdController({api,sheet,close,setCleanup:fn=>sheetCleanup=fn,afterAd:syncTelegramBack});
// Both entry points share the same busy guard, ad gate and daily limit.
$('#spin-center').onclick=()=>$('#spin-button').click();
$('#spin-button').onclick=async()=>{
  if(!requireProfile()||busy||profile.spinsToday>=5)return;
  busy=true;render();const owner=profile.userId;let spinError='';
  try {
    if(!profile.pendingSpin){
      const d=await api('/spin/prepare',{});if(profile?.userId!==owner)return;
      render(d.profile);
      const reward=d.profile.pendingSpin.reward;
      if(!profile.settings.reduceMotion&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
        const animation=$('#spin-wheel').animate([{transform:'rotate(0deg)'},{transform:`rotate(${1080-config.spinRewards.findIndex(r=>r.points===reward)*72}deg)`}],{duration:1600,easing:'cubic-bezier(.12,.6,.2,1)'});
        await animation.finished.catch(()=>{});
      }
      return;
    }
    let request={day:profile.pendingSpin.day,slot:profile.pendingSpin.slot};
    if(request.slot>1){const ad=await spinAdController.watch(()=>profile?.userId===owner&&currentPage==='spin');request={...request,adId:ad.id};}
    if(profile?.userId!==owner)return;
    const d=await api('/spin',request);if(profile?.userId!==owner)return;render(d.profile);
    toast(d.awarded?`+${pointsText(d.reward)} tPRU claimed.`:'This reward is already claimed.');
  }catch(e){if(profile?.userId===owner){spinError=e.message;toast(e.message);try{render((await api('/me')).profile);}catch{}}}finally{busy=false;render();if(spinError&&profile?.userId===owner&&currentPage==='spin')$('#spin-result').textContent=spinError;}
};
function rankMedal(rank){
  if(rank>3)return '';
  const metal=['gold','silver','bronze'][rank-1];
  return `<span class="rank-medal medal-${metal}" aria-label="${metal} badge · rank ${rank}"><svg viewBox="0 0 48 56" aria-hidden="true"><path d="m12 30-3 23 15-8 15 8-3-23" fill="currentColor" opacity=".3"/><path d="m24 2 7 4 8 1 2 8 5 7-5 7-2 8-8 1-7 4-7-4-8-1-2-8-5-7 5-7 2-8 8-1Z" fill="currentColor"/><circle cx="24" cy="22" r="13" fill="none" stroke="#151515" opacity=".3"/><text x="24" y="28" text-anchor="middle" fill="#171717" font-size="18" font-family="Arial" font-weight="700">${rank}</text></svg></span>`;
}
function rankScore(r){return pointsText(r.points);}
function rankUnit(){return 'tPRU';}
function rankEntry(r,featured=false,serial=r.position){
  const metal=r.rank<=3?['gold','silver','bronze'][r.rank-1]:'plain';
  if(featured)return `<article class="rank-champion champion-${metal} ${r.isYou?'is-you':''}" aria-label="Rank ${r.rank}, ${escapeHTML(r.name)}"><div class="champion-medal">${rankMedal(r.rank)}</div><span class="champion-avatar">${escapeHTML(avatarText(r))}</span><strong class="champion-name" title="${escapeHTML(r.name)}">${escapeHTML(r.name)}</strong><small class="champion-place">#${r.rank}${r.isYou?' · You':''}</small><strong class="champion-score">${rankScore(r)}</strong><span class="champion-unit">${rankUnit()}</span></article>`;
  return `<article class="rank-row ${r.isYou?'is-you':''}"><span class="rank-number" aria-label="Serial number ${serial}">${serial}</span><span class="rank-avatar">${escapeHTML(avatarText(r))}</span><div class="rank-name"><strong title="${escapeHTML(r.name)}">${escapeHTML(r.name)}</strong><small>${rankScore(r)} ${rankUnit()}${r.isYou?' · You':''}</small></div><span class="rank-row-position" aria-label="Rank ${r.rank}">${rankMedal(r.rank)}<strong>#${r.rank}</strong></span></article>`;
}
async function loadRanks(animateEntrance=true) {
  if(!requireProfile())return;
  const request=++rankRequest;$('#rank-top').replaceChildren();$('#rank-you').replaceChildren();$('#rank-scope').textContent='';$('#rank-list').innerHTML='<div class="rank-loading" role="status">Loading rankings…</div>';
  try {
    const data=await api('/leaderboard?period='+rankPeriod+'&mode=points');if(request!==rankRequest)return;
    $('#rank-order').textContent='Ranked by total earned tPRU, including the 2,500 tPRU welcome bonus. Weekly ranks count rewards received that week.';
    $('#rank-scope').textContent='';
    $('#rank-you').innerHTML=data.you?`<div class="rank-personal"><span class="rank-personal-avatar">${escapeHTML(avatarText(data.you))}</span><div><small>YOUR POSITION</small><strong>${escapeHTML(data.you.name||profile.displayName||profile.username||'You')}</strong><span>${rankScore(data.you)} ${rankUnit()}</span></div><strong class="rank-personal-number">#${data.you.rank}</strong></div>`:'<div class="rank-join"><strong>A place for your progress.</strong><p>Choose to appear in the community rankings.</p><button class="secondary" id="join-ranks">Join the leaderboard ↗</button></div>';
    if($('#join-ranks'))$('#join-ranks').onclick=()=>tab('settings');
    const leaders=data.entries.slice(0,3),rest=data.entries.slice(3);
    $('#rank-top').innerHTML=leaders.length?`<div class="rank-podium">${leaders.map(r=>rankEntry(r,true)).join('')}</div>`:'';
    $('#rank-list').innerHTML=data.entries.length?(rest.length?'<div class="rank-section-label"><span>COMMUNITY RANKS</span></div><div class="rank-column-labels"><span>S.No.</span><span>Member</span><span>Rank</span></div><div class="rank-community">'+rest.map((r,i)=>rankEntry(r,false,r.position||i+4)).join('')+'</div>':''):'<div class="empty-state"><span>✦</span><strong>Be among the first.</strong><p>No participants yet. Join the leaderboard and start earning.</p></div>';

    if(animateEntrance){
      const cards=document.querySelectorAll('#rank-top .rank-champion, #rank-you .rank-personal, #rank-list .rank-row');
      cards.forEach((card,index)=>{
        card.style.setProperty('--rank-drop-delay',`${Math.min(index,6)*75}ms`);
        card.classList.add('rank-arrives');
        card.addEventListener('animationend',event=>{
          if(event.animationName==='rank-card-drop')card.classList.remove('rank-arrives');
        });
      });
    }

  }catch(e){if(request!==rankRequest)return;$('#rank-list').innerHTML=`<p class="error-copy">${escapeHTML(e.message)}</p><button class="secondary" id="retry-ranks">Retry</button>`;$('#retry-ranks').onclick=loadRanks;}
}
document.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{
  rankPeriod=b.dataset.period;document.querySelectorAll('[data-period]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b));});loadRanks();
});
document.querySelectorAll('[data-rank-mode]').forEach(b=>b.onclick=()=>{rankMode=b.dataset.rankMode;document.querySelectorAll('[data-rank-mode]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b));});loadRanks();});
function fillSettings() {
  $('#settings-identity-name').textContent=profile.displayName||'Member';
}
function reloadButton(done) {
  const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent='Reload saved values';
  b.onclick=async()=>{b.disabled=true;try{render((await api('/me')).profile);done();}catch(e){toast(e.message);b.disabled=false;}};return b;
}
$('#personalize-profile').onclick=()=>{
 if(!requireProfile())return;const p=profile;
 sheet(`<span class="kicker">PERSONALIZE</span><h2>Your profile style.</h2><p class="profile-username">${escapeHTML(p.displayName||'Member')}</p><form id="profile-form"><label class="field-label" for="profile-bio-input">Bio</label><textarea id="profile-bio-input" name="bio" maxlength="160" rows="3">${escapeHTML(p.bio)}</textarea><fieldset class="avatar-picker"><legend>Avatar</legend>${[['initials','Initial'],['spark','Spark'],['diamond','Diamond'],['heart','Heart'],['orbit','Orbit']].map(([key,label])=>`<label><input type="radio" name="avatar" value="${key}" ${p.avatar===key?'checked':''}><span>${avatars[key]||escapeHTML(avatarText({...p,avatar:'initials'}))}</span><small>${label}</small></label>`).join('')}</fieldset><p id="profile-feedback" class="form-feedback" role="status"></p><button class="primary">Save profile</button></form>`);
 const f=$('#profile-form');f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('button');b.disabled=true;try{const r=await api('/profile',{displayName:p.username||p.displayName,bio:f.elements.bio.value,avatar:f.elements.avatar.value,revision:p.profileRevision});render(r.profile);close();toast('Profile saved.');}catch(err){$('#profile-feedback').textContent=err.message;b.disabled=false;}};
};
$('#profile-history').onclick=showHistory;
async function sessions() {
  if(!requireProfile())return;
  const currentView=sheet('<h2>Your sessions.</h2><p>Checking active access…</p>');
  try{const d=await api('/account');if(view!==currentView)return;
    sheet(`<h2>Your sessions.</h2><p>Review the sessions that can access your account.</p>${d.sessions.map(s=>`<div class="history-row"><span>${s.current?'This session':'Other session'}<small>Expires ${escapeHTML(formatDate(s.expiresAt))}</small></span><strong>${s.current?'Current':'Active'}</strong></div>`).join('')}<p class="dialog-note">User ID: ${escapeHTML(profile.userId)}</p><button class="secondary" id="revoke-sessions" ${d.sessions.filter(s=>!s.current).length?'':'disabled'}>Sign out other sessions</button><p class="dialog-note">This session will stay signed in.</p>`);
    $('#revoke-sessions').onclick=async event=>{const b=event.currentTarget;b.disabled=true;try{const result=await api('/sessions/revoke-others',{});if(b.isConnected)await sessions();toast(`${result.removed} other session(s) signed out.`);}catch(e){toast(e.message);b.disabled=false;}};
  }catch(e){if(view===currentView)message('Sessions unavailable.',e.message);}
}
$('#sessions').onclick=sessions;
$('#telegram-updates').onclick=async()=>{
  if(!requireProfile())return;
  const currentView=sheet('<h2>Telegram updates.</h2><p>Loading your preference…</p>');
  try{const state=await api('/notifications');if(view!==currentView)return;
    const botLink='https://t.me/'+encodeURIComponent(config.botUsername)+'?start=updates';
    sheet(`<h2>Telegram updates.</h2><p>Updates are ON by default. Get daily check-in reminders, referral updates and announcements. You can turn them off here at any time.</p>${state.enabled&&state.deliveryAvailable===false?`<p>Your updates are ON, but Telegram delivery is unavailable. Open the bot and unblock it if needed.</p><a class="secondary" href="${escapeHTML(botLink)}" id="start-updates">Open PRUVO bot ↗</a>`:''}${state.available?`<button class="primary center" id="toggle-updates">${state.enabled?'Pause updates':'Enable updates'}</button>`:`<p>Start the PRUVO bot to enable these messages.</p><a class="primary center" href="${escapeHTML(botLink)}" id="start-updates">Open PRUVO bot ↗</a>`}<p class="dialog-note">You can also send /stop in the bot to pause updates.</p>`);
    const toggle=$('#toggle-updates');if(toggle)toggle.onclick=async()=>{toggle.disabled=true;try{await api('/notifications',{enabled:!state.enabled});close();toast(state.enabled?'Telegram updates paused.':'Telegram updates enabled.');}catch(e){toast(e.message);toggle.disabled=false;}};
    const start=$('#start-updates');if(start)start.onclick=e=>{if(window.Telegram?.WebApp?.openTelegramLink){e.preventDefault();window.Telegram.WebApp.openTelegramLink(botLink);}};
  }catch(e){if(view===currentView)message('Updates unavailable.',e.message);}
};
$('#export-data').onclick=async event=>{
  if(!requireProfile())return;const b=event.currentTarget;b.disabled=true;
  try{const data=await api('/account/export'),url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='PRUVO-my-data.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);toast('Your data download is ready.');
  }catch(e){toast(e.message);}finally{b.disabled=false;}
};
$('#help').onclick=()=>{
  sheet(`<span class="dialog-icon">✦</span><h2>A little clarity.</h2><div class="faq"><details open><summary>How do I unlock tasks?</summary><p>Add your email and Twitter handle when you join. Full name is optional. Choose a username or use your Telegram username. You can edit them in Settings. This form does not verify your identity or social accounts.</p></details><details><summary>What can I earn?</summary><p>Earn tPRU through tasks, daily activity and qualified referrals. Build your balance toward planned PRUVO token conversion. Eligibility, conversion rate and timing will be announced.</p></details><details><summary>Where is the daily spin?</summary><p>Tap Daily Spin on Home or open Tasks, then Daily spin. You can spin up to five times per UTC day. The first is free. Each of the other four requires completing a new rewarded ad to claim the revealed reward. Ad duration is set by the advertiser. Rewards range from 250 to 5,000 tPRU, with chances shown before you spin.</p></details><details><summary>What is public?</summary><p>If you join the leaderboard, your Telegram display name, avatar and scores are visible. Full name, email and social handles remain private. You can leave in Settings.</p></details><details><summary>Does connecting a wallet send money?</summary><p>No. You approve a signature to prove ownership. View your balance and public activity, or disconnect at any time. Never share a recovery phrase or private key.</p></details></div><p><a href="/privacy">Privacy & safety ↗</a></p>`);
};
function showSignedOut() {
  signedOutFlag=true;try{sessionStorage.setItem('pruvo-signed-out','yes');}catch{}
  sessionEpoch++;winter.reset();walletController.reset();bountyController.reset();marketController.reset();onboardingShown=false;$('#onboarding').hidden=true;profile=null;rankRequest++;if($('#sheet').open)close();$('main').hidden=true;$('nav').hidden=true;$('#connection').hidden=true;
  $('#signed-out').hidden=false;$('#signed-out').innerHTML=`<div class="page-heading"><span class="kicker">SEE YOU AROUND</span><h1>You’re signed out.</h1><p>${config?.sandbox?'Your guest session has ended. Starting again creates a new account; earlier progress will not transfer.':'Reopen the Mini App in Telegram for a fresh sign-in, then continue.'}</p></div><button class="primary" id="sign-in-again">${config?.sandbox?'Start new guest account':'Continue with Telegram'} <span>↗</span></button>`;
  $('#sign-in-again').onclick=()=>{signedOutFlag=false;try{sessionStorage.removeItem('pruvo-signed-out');}catch{}boot();};
}
$('#sign-out').onclick=()=>{
  if(!requireProfile())return;
  sheet(`<h2>Sign out of PRUVO?</h2><p>${profile.kind==='sandbox'?'This guest account has no recovery login. Signing out removes access through this browser session. A new account starts with new progress.':'Your saved progress stays linked to your Telegram account. Reopen the Mini App to sign in again.'}</p><button class="primary" id="confirm-sign-out">Sign out</button><button class="secondary" id="keep-session">Stay here</button>`);
  $('#keep-session').onclick=close;$('#confirm-sign-out').onclick=async event=>{const b=event.currentTarget;b.disabled=true;try{await api('/logout',{});showSignedOut();}catch(e){toast(e.message);b.disabled=false;}};
};

function identityForm(p,editing=false){
  return `<form id="identity-form" novalidate><input type="hidden" name="revision" value="${p.accountRevision}"><div class="identity-section-label">Your identity</div><label class="field-label" for="account-username">Username ${editing?'':'<small>Optional</small>'}</label><div class="handle-input"><span>@</span><input id="account-username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32" value="${escapeHTML(p.username||'')}" placeholder="${escapeHTML(p.telegramUsername||'Choose a username')}"></div><p class="field-hint" id="username-status" role="status">${editing?'One username across your profile, tasks and rankings.':p.telegramUsername?'Leave blank to use @'+escapeHTML(p.telegramUsername)+'.':'Leave blank and we’ll create a unique username.'}</p><label class="field-label" for="full-name">Full name <small>Optional</small></label><input id="full-name" name="fullName" autocomplete="name" placeholder="Your name (optional)" maxlength="100" value="${escapeHTML(p.fullName||(!editing?p.firstName:'')||'')}"><div class="identity-section-label">Contact details</div><label class="field-label" for="account-email">Email <small>Required</small></label><input id="account-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" required maxlength="254" value="${escapeHTML(p.email)}"><label class="field-label" for="account-twitter">Twitter handle <small>Required</small></label><div class="handle-input"><span>@</span><input id="account-twitter" name="twitter" placeholder="your_handle" autocapitalize="none" spellcheck="false" required pattern="@?[A-Za-z0-9_]{1,15}" maxlength="16" value="${escapeHTML(p.twitter)}"></div><label class="privacy-check"><input type="checkbox" name="privacyAcknowledged" ${editing?'checked':''} required><span>I agree to my details being stored to set up my account. <a href="/privacy">Privacy & safety</a></span></label><p class="form-feedback" id="identity-feedback" role="status"></p><div class="identity-actions"><button class="secondary" id="identity-back" type="button">← Back</button><button class="primary" id="identity-save" type="submit">${editing?'Save details':'Get started'} <span>↗</span></button></div></form>`;
}
function bindIdentityForm(editing=false){
  const form=$('#identity-form');
  const usernameWatch=watchUsername({input:form.elements.username,status:$('#username-status'),buttons:[$('#identity-save')],api,optional:!editing,fallback:profile.telegramUsername||''});
  $('#identity-back').onclick=()=>editing?close():showWelcome();
  if(editing)sheetBack=()=>$('#identity-back').click();
  form.onsubmit=async event=>{
    event.preventDefault();if(!form.reportValidity()||!await usernameWatch.ensure())return;
    const b=$('#identity-save');if(b.disabled)return;b.disabled=true;$('#identity-feedback').textContent='Saving your profile…';
    const data={revision:Number(form.elements.revision.value),privacyAcknowledged:form.elements.privacyAcknowledged.checked};
    for(const name of ['fullName','username','email','twitter'])data[name]=form.elements[name].value;
    try{
      const result=await api('/onboarding',data);render(result.profile);
      if(editing){if(form.isConnected)close();toast('Account details saved.');}
      else{onboardingShown=false;$('#onboarding').hidden=true;$('main').hidden=false;$('nav').hidden=false;tab('home');toast('Profile saved.');}
    }catch(e){if(form.isConnected){$('#identity-feedback').textContent=e.message;if(e.status===409&&e.message.includes('changed'))$('#identity-feedback').append(reloadButton(()=>editing?$('#account-details').click():(onboardingShown=false,showOnboarding())));}}
    finally{if(b.isConnected)b.disabled=false;}
  };
}
function showOnboarding(){
  if(!profile)return;$('main').hidden=true;$('nav').hidden=true;$('#signed-out').hidden=true;$('#onboarding').hidden=false;
  if($('#sheet').open)close();if(onboardingShown)return;onboardingShown=true;
  $('#onboarding').innerHTML=`<div id="onboarding-welcome" class="onboarding-heading" hidden><span class="onboarding-mark"><img src="/pruvo-home-symbol.png" alt="PRUVO"></span><h1>Your next chapter.</h1><p>Set up your profile to begin.</p><button class="primary" id="resume-onboarding">Continue setup <span>↗</span></button><button class="secondary" id="onboarding-bounty">Bug Bounty Program ↗</button></div><div class="onboarding-heading" id="onboarding-heading"><span class="onboarding-mark"><img src="/pruvo-home-symbol.png" alt="PRUVO"></span><span class="kicker">WELCOME TO PRUVO</span><h1>Make yourself at home.</h1><p></p><div class="setup-summary"><span>01 · Your identity</span><span>02 · Contact details</span></div></div>${identityForm(profile)}`;
  bindIdentityForm();
  $('#resume-onboarding').onclick=()=>{$('#onboarding-welcome').hidden=true;$('#onboarding-heading').hidden=false;$('#identity-form').hidden=false;};
  $('#onboarding-bounty').onclick=()=>tab('bounty');
  syncTelegramBack();
}
function showWelcome(){$('#onboarding-heading').hidden=true;$('#identity-form').hidden=true;$('#onboarding-welcome').hidden=false;}
$('#account-details').onclick=()=>{if(!requireProfile())return;sheet(`<span class="kicker">YOUR PRIVATE ACCOUNT DETAILS</span><h2>Make it yours.</h2>${identityForm(profile,true)}`);bindIdentityForm(true);};
$('#copy-user-id').onclick=async()=>{if(!profile)return;try{await navigator.clipboard.writeText(profile.userId);toast('User ID copied.');}catch{toast(profile.userId);}};
const marketController=createMarketController({tonEnabled:()=>!!(config?.tonWithdrawals||config?.withdrawalPilot),onRewardPaid:()=>{if(location.hash==='#wallet')walletController.show();},api,escapeHTML,sheet,close,toast,refreshProfile:async()=>render((await api('/me')).profile),getUser:()=>profile?.userId,hiddenBalance:()=>profile?.settings.hideBalance});
const bountyController=createBountyController({api,escapeHTML,formatDate,toast,sheet,close,profile:()=>profile});
if(new URLSearchParams(location.search).get('view')==='privacy'||location.hash==='#privacy')privacyController.open();
tab(location.hash.slice(1) || 'home',false); boot();

function renderStreak(streak){
  if(!streak)return;
  $('#streak-days').textContent=streak.days+' day'+(streak.days===1?'':'s');
  $('#streak-cycle').textContent='Day '+streak.cycleDay+' of 30';
  $('#streak-progress').value=streak.cycleDay;
  for(const [id,goal] of [['streak-seven',7],['streak-thirty',30]]){
    $( '#'+id).classList.toggle('achieved',streak.cycleDay>=goal);
    $('#'+id+' small').textContent=streak.cycleDay>=goal?'Milestone reached':(goal-streak.cycleDay)+' days to go';
  }
  $('#streak-note').textContent=streak.cycleDay===30?'Cycle complete. Your next daily claim starts a new 30-day cycle.':'Claim daily. Miss a UTC day and the streak resets. Bonuses repeat each 30-day cycle.';
}
let teamRequest=0,teamOffset=null;
async function loadTeam(append=false){
  const request=++teamRequest,owner=profile?.userId;
  if(!append){teamOffset=null;$('#team-list').innerHTML='';$('#invite-link-preview').textContent='Loading your permanent link…';}
  $('#team-feedback').textContent='Loading your team…';
  $('#team-refresh').disabled=true;
  if(!append){$('#team-active').textContent='—';$('#team-inactive').textContent='—';$('#team-total').textContent='Loading…';}
  $('#team-more').disabled=true;
  try{
    const data=await api('/referrals/team?offset='+(append?teamOffset||0:0));
    if(request!==teamRequest||profile?.userId!==owner||currentPage!=='frens')return;
    $('#team-active').textContent=data.active;$('#team-inactive').textContent=data.inactive;$('#team-total').textContent=data.total+' members';
    const rows=data.members.map(m=>`<article class="team-member ${m.active?'is-active':''}"><div class="team-member-heading"><div class="team-avatar" aria-hidden="true">${escapeHTML([...(m.name||m.username||'Member').trim()][0]?.toUpperCase()||'♡')}</div><div class="team-person"><small>TEAM MEMBER</small><strong>${escapeHTML(m.name||m.username||'Member')}</strong></div><span class="team-state ${m.active?'active':''}"><span aria-hidden="true">●</span> ${m.active?'Active':'Inactive'}</span></div><div class="team-member-footer"><div class="team-qualification ${m.qualified?'qualified':''}"><span aria-hidden="true">${m.qualified?'✓':'◷'}</span><span>${m.qualified?'Qualified referral':'Profile completion pending'}<small>${m.qualified?'Referral counted':'Not counted yet'}</small></span></div><div class="team-ping-action"><button class="team-ping" data-ping="${escapeHTML(m.id)}" ${m.canPing?'':'disabled'} aria-label="Ping ${escapeHTML(m.name||m.username||'team member')}">Ping ↗</button>${m.canPing?'':`<small>${escapeHTML(m.active?'Already active':m.pingStatus)}</small>`}</div></div></article>`).join('');
    if(append)$('#team-list').insertAdjacentHTML('beforeend',rows);else $('#team-list').innerHTML=rows||'<div class="team-empty">No team members yet.<br>Invite a friend using your link below. Their activity and Ping option will appear here. Referrals qualify after profile completion.</div>';
    teamOffset=data.nextOffset;$('#team-more').hidden=teamOffset===null;$('#team-more').disabled=false;$('#team-more').textContent='Load more members';$('#team-feedback').textContent='';
  }catch(error){if(request===teamRequest&&profile?.userId===owner){$('#team-total').textContent='Unavailable';$('#team-feedback').textContent=error.message;$('#team-more').hidden=false;$('#team-more').disabled=false;$('#team-more').textContent='Retry loading team';}}
  if(request===teamRequest&&profile?.userId===owner)$('#team-refresh').disabled=false;
  if(!append&&profile?.kind==='telegram')try{const invite=await referralInvite();if(request===teamRequest&&profile?.userId===owner)$('#invite-link-preview').textContent=invite.link;}catch(error){if(request===teamRequest)$('#invite-link-preview').textContent=error.message;}
  else if(profile?.kind!=='telegram')$('#invite-link-preview').textContent='Open PRUVO in Telegram to invite friends.';
}
$('#team-refresh').onclick=()=>loadTeam();
$('#team-more').onclick=()=>loadTeam(teamOffset!==null);
$('#team-list').addEventListener('click',async event=>{
  const button=event.target.closest('[data-ping]');if(!button||button.disabled)return;
  const owner=profile?.userId;button.disabled=true;button.textContent='Sending…';
  try{await api('/referrals/ping',{memberId:button.dataset.ping});if(profile?.userId!==owner)return;toast('Ping queued. Your friend can open PRUVO from the message.');loadTeam();}
  catch(error){if(profile?.userId===owner){toast(error.message);button.disabled=false;button.textContent='Ping';}}
});

let challengeRequest=0;
async function loadChallenge(){
 const request=++challengeRequest,epoch=sessionEpoch,el=$('#challenge-content');
 el.innerHTML='<p>Loading your challenge progress…</p>';
 try{const result=await api('/challenge');if(request===challengeRequest&&epoch===sessionEpoch)renderChallenge(result);}catch(e){if(request!==challengeRequest||epoch!==sessionEpoch)return;el.innerHTML='<p>'+escapeHTML(e.message)+'</p><button id="challenge-retry">Retry</button>';$('#challenge-retry').onclick=loadChallenge;}
}
function renderChallenge(c){
 ++interestRequest;
 updateInterestHome({...c.interest,phase:c.phase,joined:c.joined,enrollmentClosed:c.enrollmentClosed});
 if(c.phase==='ended'){
  const result=c.requirementsMet?'You qualified for 1 TON. Check your reward and withdrawal status in Wallet.':c.joined?'You didn’t qualify for this challenge. Thanks for taking part.':'Registration and qualification have closed.';
  $('#challenge-content').innerHTML='<article class="challenge-step"><span class="kicker">ENDED · 17 DEC 2026</span><h2>Challenge closed</h2><p>'+result+'</p>'+(c.requirementsMet?'<button class="primary" id="challenge-wallet">Open Wallet</button>':'')+'</article>';
  if(c.requirementsMet)$('#challenge-wallet').onclick=()=>tab('wallet');
  return;
 }
 const p=c.progress,rows=[['Daily check-in',p.checkins,7,'Claim daily tPRU on 7 different UTC days.','home'],['Daily spins',p.spinDays,7,'Complete all 5 spins on each of 7 different UTC days.','spin'],['Invite friends',p.referrals,5,'5 new friends must register through your referral link during the challenge.','frens'],['Qualified friends',p.qualified,3,'Each friend needs a completed profile, 3 check-in days and 10 spins total.','frens']];
 const canJoin=c.phase==='upcoming'?!!c.interest&&!c.interest.interested:c.phase==='active'&&!c.enrollmentClosed&&!!c.partner&&c.remaining>0;
 const completed=rows.filter(([,n,target])=>n>=target).length;
 const phaseLabel=c.joined?'YOUR PLACE IS RESERVED':c.phase==='upcoming'?'STARTS 30 NOVEMBER':c.enrollmentClosed?'REGISTRATION CLOSED':c.phase==='ended'?'CAMPAIGN CLOSED':'LIMITED ACCESS';
 $('#challenge-content').innerHTML=`<article class="challenge-reward"><div class="challenge-hero-top"><span class="challenge-live-dot"></span><span>${phaseLabel}</span><span class="challenge-edition">01 / PRUVO</span></div><div class="challenge-prize"><div><span class="kicker">COMPLETE. QUALIFY. UNLOCK.</span><h2>1 <span>TON</span></h2><p>Your next milestone.</p></div><div class="challenge-coin" aria-hidden="true"><svg viewBox="0 0 100 100" fill="none"><path d="M25 28h50c4 0 6 4 4 7L53 76c-1.5 2.5-4.5 2.5-6 0L21 35c-2-3 0-7 4-7Z" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/><path d="M50 30v45" stroke="currentColor" stroke-width="4"/></svg></div></div><div class="challenge-pool-stats"><div><small>REWARD POOL</small><strong>10,000 <span>TON</span></strong></div><div><small>${c.enrollmentClosed?'REGISTRATION':'PLACES LEFT'}</small><strong>${c.enrollmentClosed?'Closed':c.remaining.toLocaleString()} <span>${c.enrollmentClosed?'':'/ 10,000'}</span></strong></div></div><div class="challenge-pool-footer"><span>${c.enrollmentClosed?'Registered participants only':'First come, first served'}</span><span>1 TON per participant</span></div>${!c.joined?`<button class="primary" id="challenge-join" ${canJoin?'':'disabled'}>${c.phase==='upcoming'?(c.interest?.interested?'Interest registered ✓':'Register Interest'):c.enrollmentClosed||c.phase==='ended'?'Enrollment closed':!c.partner?'Enrollment opens soon':!c.remaining?'All places reserved':'Join Challenge'} <span>↗</span></button>`:`<div class="challenge-enrolled">✓ ${escapeHTML(c.status)}</div>`}</article><div class="challenge-date-strip"><span><small>START</small>30 Nov<small class="challenge-clock">00:00 UTC</small></span><span class="challenge-date-line" aria-hidden="true"></span><span><small>FINISH</small>17 Dec<small class="challenge-clock">18:30 UTC</small></span><span class="challenge-year">2026 · UTC</span></div><div class="challenge-progress-heading"><div><span class="kicker">THE PATH TO YOUR REWARD</span><h2>Your progress</h2></div><span class="challenge-progress-total">${completed}<small> / 4</small></span></div><div class="challenge-requirements">${rows.map(([name,n,target,description,route],i)=>`<article class="challenge-step challenge-progress-step ${n>=target?'is-complete':''}"><div><span class="challenge-step-number">${n>=target?'✓':String(i+1).padStart(2,'0')}</span><h3>${name}</h3><strong>${Math.min(n,target)}<small> / ${target}</small></strong></div><progress max="${target}" value="${Math.min(n,target)}" aria-label="${name}"></progress><p>${description}</p><button data-challenge-route="${route}">${n>=target?'View':'Continue'} ↗</button></article>`).join('')}</div><article class="challenge-step challenge-partner"><div><span class="challenge-step-number">05</span><h3>Partner Tasks</h3><strong>${c.signup?.status==='verified'?'Verified ✓':c.signup?.status==='pending'?'Under review':'Not submitted'}</strong></div>${c.partner?`<p>Create an account on ${escapeHTML(c.partner.title)} and submit your Partner referral code.</p><a class="secondary" href="${escapeHTML(c.partner.url)}" target="_blank" rel="noopener noreferrer">Open Partner site ↗</a>${c.signup?.status==='rejected'?'<p>Your previous submission could not be verified. Check your code and resubmit.</p>':''}${c.signup?.status!=='verified'?`<form id="challenge-partner-form"><label>Partner referral code<input name="code" minlength="3" maxlength="100" pattern="[A-Za-z0-9_-]{3,100}" required autocomplete="off"></label><button class="primary" ${c.phase!=='active'?'disabled':''}>Submit for verification</button></form>`:''}`:'<p>Partner signup details will appear here once available.</p>'}<p class="challenge-note">You can check your Partner submission status here.</p></article><details class="challenge-step"><summary>Qualified friends · ${p.qualified} / 3</summary>${c.friends.map(f=>`<p><strong>${escapeHTML(f.username)}</strong> · ${f.qualified?'Qualified':'In progress'}<br>${f.checkins}/3 check-in days · ${f.spins}/10 spins</p>`).join('')||'<p>Invite friends to start building your team.</p>'}</details><details class="challenge-step challenge-rules"><summary>Campaign details <span>＋</span></summary><p>New registration is closed. Previously registered participants have until 17 December 2026, 23:59 IST (before 18:30 UTC) to complete their check-ins, spins and referral goals. Daily activity resets at 00:00 UTC.</p><p>Each participant can earn 1 TON after all requirements and verification are complete, subject to the limited reward pool.</p></details><div id="challenge-interest-panel"></div><button class="secondary" id="challenge-refresh">↻ Refresh progress</button>`;
 if(c.phase==='upcoming'&&c.interest)renderChallengeInterest(c.interest);
 document.querySelectorAll('[data-challenge-route]').forEach(b=>b.onclick=()=>tab(b.dataset.challengeRoute));
 $('#challenge-refresh').onclick=loadChallenge;
 const join=$('#challenge-join');if(join)join.onclick=async()=>{if(c.phase==='upcoming'){$('#challenge-interest-panel').scrollIntoView({behavior:'smooth',block:'start'});return;}join.disabled=true;try{renderChallenge(await api('/challenge/join',{}));}catch(e){toast(e.message);join.disabled=false;}};
 const form=$('#challenge-partner-form');if(form)form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector('button');button.disabled=true;try{renderChallenge(await api('/challenge/partner',{code:new FormData(form).get('code')}));toast('Submitted for Partner verification.');}catch(e){toast(e.message);button.disabled=false;}};
}

let interestRequest=0, interestInFlightEpoch=null;
async function refreshChallengeInterest(){
 if(interestInFlightEpoch===sessionEpoch)return;
 interestInFlightEpoch=sessionEpoch;
 const request=++interestRequest,epoch=sessionEpoch;
 try{const state=await api('/challenge/interest');if(request!==interestRequest||epoch!==sessionEpoch||signedOutFlag)return;updateInterestHome(state);if(currentPage==='challenge'&&state.phase==='upcoming'&&$('#challenge-interest-panel'))renderChallengeInterest(state);else if(currentPage==='challenge'&&document.querySelector('.challenge-interest'))loadChallenge();}catch{}finally{if(interestInFlightEpoch===epoch)interestInFlightEpoch=null;}
}
function updateInterestHome(state){
 const card=$('.challenge-home'),badge=$('#challenge-interest-saved');
 card.hidden=state.phase==='ended';badge.hidden=true;
 if(card.hidden)return;
 const label=state.joined?'Complete Your Tasks':state.phase==='upcoming'?(state.interested?'Interest registered ✓':'Register Interest'):state.enrollmentClosed?'View Challenge':'Join Challenge';
 card.querySelector('button').innerHTML=label+' <span>↗</span>';
}
function renderChallengeInterest(state){
 updateInterestHome(state);
 const panel=$('#challenge-interest-panel')||$('#challenge-content');
 panel.innerHTML=`<article class="challenge-step challenge-interest"><span class="kicker">PRUVO CHALLENGE · 30 NOVEMBER</span><h2>${state.interested?'You’re on the list.':'Be ready for the challenge.'}</h2><p>Opens 30 November 2026 at 00:00 UTC.</p>${state.interested?'<p>Your interest is saved. Come back when the challenge opens.</p><button class="primary" id="interest-home">Back to Home ↗</button>':`<p>Complete today’s check-in and the social tasks, then register in one tap.</p><div class="interest-gate"><span>Today’s daily check-in</span><strong>${state.dailyComplete?'✓ Done':'Pending'}</strong></div>${!state.dailyComplete?'<button class="secondary" id="interest-daily">Claim daily tPRU ↗</button>':''}<div class="interest-gate"><span>Social tasks</span><strong>${state.pendingSocial.length?state.pendingSocial.length+' pending':'✓ Done'}</strong></div>${state.pendingSocial.length?`<p>${state.pendingSocial.map(t=>escapeHTML(t.title)).join('<br>')}</p><button class="secondary" id="interest-social">Complete social tasks ↗</button>`:''}<button class="primary" id="interest-register" ${state.canRegister?'':'disabled'}>Register Interest <span>↗</span></button><button class="secondary" id="interest-refresh">Refresh task status</button>`}<p class="challenge-note">Interest registration does not reserve a reward or an FCFS place.</p></article>`;
 const home=$('#interest-home');if(home)home.onclick=()=>tab('home');
 const daily=$('#interest-daily');if(daily)daily.onclick=async()=>{daily.disabled=true;try{const r=await api('/daily',{});render(r.profile);await loadChallenge();}catch(e){toast(e.message);daily.disabled=false;}};
 const social=$('#interest-social');if(social)social.onclick=()=>{taskFilter='social';renderTasks();tab('tasks');};
 const refresh=$('#interest-refresh');if(refresh)refresh.onclick=loadChallenge;
 const register=$('#interest-register');if(register)register.onclick=async()=>{register.disabled=true;try{const state=await api('/challenge/interest',{});updateInterestHome(state);tab('home');toast('Interest registered. See you on 30 November.');}catch(e){toast(e.message);await loadChallenge();}};
}

// Replay a brief tactile coin animation on tap or keyboard activation.
const homeCoin = document.querySelector('#home-logo-touch');
if (homeCoin) homeCoin.addEventListener('click', () => {
  if (document.documentElement.classList.contains('reduce-motion') || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  homeCoin.classList.remove('coin-tapped');
  void homeCoin.offsetWidth;
  homeCoin.classList.add('coin-tapped');
});
if (homeCoin) homeCoin.addEventListener('animationend', () => homeCoin.classList.remove('coin-tapped'));

// Run after authenticated data is rendered and Home is visible, never on first touch.
function playBalanceEntrance(){
  if(balanceEntranceDone||!profile?.onboarded||document.hidden)return;
  const card=document.querySelector('#home .balance-vault');
  if(!card||document.querySelector('#home').hidden)return;
  balanceEntranceDone=true;
  if(profile.settings?.reduceMotion||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  const owner=profile.userId;
  clearTimeout(balanceEntranceTimer);
  balanceEntranceTimer=setTimeout(()=>{
    if(document.hidden||currentPage!=='home'||profile?.userId!==owner){balanceEntranceDone=false;return;}
    card.classList.remove('balance-arrives');
    void card.offsetWidth;
    card.classList.add('balance-arrives');
    playBalanceLandingSound(owner);
  },250);
}
async function playBalanceLandingSound(owner){
  const Audio=window.AudioContext||window.webkitAudioContext;
  if(!Audio)return;
  let audio;
  try{
    audio=new Audio();
    // Never defer blocked autoplay to a later click or touch.
    if(audio.state!=='running'){await audio.close();return;}
    const start=audio.currentTime+.48;
    for(const [delay,strength] of [[0,.025],[.2,.012],[.34,.006]]){
      for(const [frequency,weight] of [[1450,1],[2310,.5],[3640,.2]]){
        const oscillator=audio.createOscillator(),gain=audio.createGain();
        oscillator.type='sine';oscillator.frequency.setValueAtTime(frequency,start+delay);
        gain.gain.setValueAtTime(strength*weight,start+delay);
        gain.gain.exponentialRampToValueAtTime(.0001,start+delay+.16);
        oscillator.connect(gain);gain.connect(audio.destination);
        oscillator.start(start+delay);oscillator.stop(start+delay+.18);
      }
    }
    const stop=()=>{if(audio.state!=='closed')audio.close().catch(()=>{});};
    const onHide=()=>{if(document.hidden||profile?.userId!==owner)stop();};
    document.addEventListener('visibilitychange',onHide);
    setTimeout(()=>{document.removeEventListener('visibilitychange',onHide);stop();},1100);
  }catch{if(audio&&audio.state!=='closed')audio.close().catch(()=>{});}
}
let balanceHiddenAt=0;
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){balanceHiddenAt=Date.now();return;}
  if(balanceHiddenAt&&Date.now()-balanceHiddenAt>30000)balanceEntranceDone=false;
  if(currentPage==='home')playBalanceEntrance();
});

function updateDailyCountdown(){
  if(!profile?.dailyClaimed||!Number.isFinite(profile.nextDailyAt))return;
  const seconds=Math.max(0,Math.ceil((profile.nextDailyAt-Date.now()-dailyClockOffset)/1000));
  const clock=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
  $('#daily').textContent=`Daily tPRU claimed · ${clock}`;
  $('#daily-note').textContent='Next claim at 12 AM UTC (00:00)';
  $('#task-daily-status').textContent=`Next claim in ${clock} · 00:00 UTC`;
  if(!seconds&&!dailyResetFetching&&Date.now()>=dailyResetRetryAt&&!busy){
    dailyResetFetching=true;dailyResetRetryAt=Date.now()+10000;const owner=profile.userId;
    api('/me').then(d=>{if(profile?.userId===owner)render(d.profile);}).catch(()=>{}).finally(()=>dailyResetFetching=false);
  }
}
setInterval(()=>{if(!document.hidden)updateDailyCountdown();},1000);

function playProfileEntrance(){
  if(profile?.settings?.reduceMotion||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  const cards=document.querySelectorAll('#profile .compact-profile, #profile .profile-stats, #profile .edition-badge, #profile .menu-list');
  cards.forEach((card,index)=>{
    card.classList.remove('profile-arrives');
    card.style.setProperty('--profile-drop-delay',`${Math.min(index,5)*80}ms`);
    void card.offsetWidth;
    card.classList.add('profile-arrives');
    card.onanimationend=event=>{
      if(event.target===card&&event.animationName==='rank-card-drop')card.classList.remove('profile-arrives');
    };
  });
}

// Refresh the published catalog without interrupting an open task or ad.
let socialCatalogRefreshing=false;
async function refreshSocialCatalog(){
 if(!config||!profile||document.hidden||socialCatalogRefreshing)return;
 socialCatalogRefreshing=true;
 try{const {tasks}=await api('/social-tasks');if(JSON.stringify(tasks)!==JSON.stringify(config.socialTasks)){config.socialTasks=tasks;renderTasks();}}catch{}finally{socialCatalogRefreshing=false;}
}
setInterval(refreshSocialCatalog,30000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshSocialCatalog();});

$('#team-ping-all').onclick=async()=>{
 if(!requireProfile())return;
 const button=$('#team-ping-all');button.disabled=true;button.textContent='Sending…';
 try{const result=await api('/referrals/ping-all',{});toast(result.queued?`Reminder queued for ${result.queued} referrals.`:'No referrals need a ping. Active members, updates-off accounts and members pinged in the last 24 hours are skipped.');await loadTeam();}
 catch(error){toast(error.message);}
 finally{button.disabled=false;button.textContent='Ping all';}
};
