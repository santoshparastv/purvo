export function createBountyController({api,escapeHTML:e,formatDate,toast,sheet,close,profile}){
  const $=s=>document.querySelector(s);
  const names={received:'Received',reviewing:'Under review','needs-info':'More information needed',resolved:'Resolved',duplicate:'Duplicate','not-eligible':'Not eligible'};
  let request=0,draft=null,reports=[],submitting=false;
  const policies=`<div class="bounty-scope"><h2>What to report</h2><p>Account access issues, exposed private data, task or reward manipulation, and wallet-linking vulnerabilities in PRUVO.</p><h2>Test responsibly</h2><p>Use only your own accounts and test data. Stop if another person’s information appears. Do not copy private data, move funds, spam, disrupt service or test third-party wallets, Telegram or TON infrastructure.</p><h2>Rewards & review</h2><p>Reports are reviewed for reproducibility, impact and duplicates. Reward amounts have not been announced. Submitting a report does not guarantee tPRU, tokens or payment.</p></div>`;
  async function show(){
    if(!profile())return;const seq=++request;
    $('#bounty-panel').innerHTML=`<div class="bounty-intro"><span class="bounty-symbol">◇</span><div><span class="kicker">BUG BOUNTY PROGRAM</span><h2>Small report.<br>Meaningful impact.</h2><p>A private place to share security findings.</p></div></div><button class="primary" id="bounty-new">Report a vulnerability <span>↗</span></button>${policies}<div class="section-label"><h2>Your reports</h2><button id="bounty-refresh">Refresh ↻</button></div><div id="bounty-reports" aria-live="polite">Loading your reports…</div><p class="practice-note">Only you and authorized PRUVO operators can access your report. Never include passwords, seed phrases, OTPs or identity documents.</p>`;
    $('#bounty-new').onclick=()=>{if(submitting){toast('Your report is being saved. Please wait.');return;}if(!draft)draft={requestKey:crypto.randomUUID(),title:'',area:'account',severity:'unsure',steps:'',impact:'',acknowledged:false};form();};
    $('#bounty-refresh').onclick=show;
    try{
      const data=await api('/bounty/reports');if(seq!==request||!profile())return;reports=data.reports;
      $('#bounty-reports').innerHTML=reports.length?reports.map(r=>`<button class="report-row" data-report="${e(r.id)}"><span><strong>${e(r.title)}</strong><small>${e(r.id)} · ${e(formatDate(r.createdAt,true))}</small></span><em>${e(names[r.status]||r.status)} ↗</em></button>`).join(''):'<div class="bounty-empty">No reports yet. Your submissions and review updates will appear here.</div>';
      document.querySelectorAll('[data-report]').forEach(b=>b.onclick=()=>detail(reports.find(r=>r.id===b.dataset.report)));
    }catch(error){if(seq===request&&$('#bounty-reports'))$('#bounty-reports').textContent=error.message;}
  }
  function form(){
    if(submitting){toast("Your report is being saved. Please wait.");return;}
    sheet(`<span class="kicker">REPORT · STEP 1 OF 2</span><h2>Tell us what you found.</h2><p>Describe the issue using test data. Your draft stays here while you go back.</p><form id="bounty-form"><label class="field-label" for="bug-title">Report title</label><input id="bug-title" name="title" required minlength="8" maxlength="120" value="${e(draft.title)}" placeholder="A short, specific description"><div class="report-fields"><label class="field-label">Affected area<select name="area">${['account','tasks','wallet','privacy','other'].map(v=>`<option value="${v}" ${draft.area===v?'selected':''}>${v[0].toUpperCase()+v.slice(1)}</option>`).join('')}</select></label><label class="field-label">Suggested severity<select name="severity">${['unsure','low','medium','high','critical'].map(v=>`<option value="${v}" ${draft.severity===v?'selected':''}>${v==='unsure'?'Not sure':v[0].toUpperCase()+v.slice(1)}</option>`).join('')}</select></label></div><label class="field-label" for="bug-steps">Steps to reproduce</label><textarea id="bug-steps" name="steps" required minlength="30" maxlength="4000" rows="5" placeholder="1. Where you started\n2. What you did\n3. Expected and actual result">${e(draft.steps)}</textarea><label class="field-label" for="bug-impact">Security impact</label><textarea id="bug-impact" name="impact" required minlength="15" maxlength="2000" rows="3" placeholder="Who could be affected and how?">${e(draft.impact)}</textarea><label class="privacy-check"><input type="checkbox" name="acknowledged" required ${draft.acknowledged?'checked':''}><span>I have read the reporting guidance and removed secrets and other people’s private data.</span></label><button class="primary" type="submit">Review report <span>↗</span></button></form>`,()=>{saveDraft();close();});
    $('#bounty-form').oninput=saveDraft;
    $('#bounty-form').onsubmit=event=>{event.preventDefault();saveDraft();review();};
  }
  function saveDraft(){const f=$('#bounty-form');if(!f||!draft)return;for(const key of ['title','area','severity','steps','impact'])draft[key]=f.elements[key].value;draft.acknowledged=f.elements.acknowledged.checked;}
  function review(){
    sheet(`<span class="kicker">REPORT · STEP 2 OF 2</span><h2>Ready to send?</h2><p>This report is private. You can track its status in Your reports.</p><div class="report-detail"><strong>${e(draft.title)}</strong><p>${e(draft.area)} · Suggested severity: ${e(draft.severity)}</p><h3>Steps to reproduce</h3><p class="preserve-lines">${e(draft.steps)}</p><h3>Security impact</h3><p class="preserve-lines">${e(draft.impact)}</p></div><p class="form-feedback" id="report-feedback" role="status"></p><button class="primary" id="report-submit">Submit private report <span>↗</span></button><button class="secondary" id="report-edit">← Edit report</button>`,form);
    $('#report-edit').onclick=form;
    $('#report-submit').onclick=async event=>{
      if(submitting)return;submitting=true;const owner=profile()?.userId;
      const button=event.currentTarget;button.disabled=true;$('#report-feedback').textContent='Submitting…';
      const submitted=structuredClone(draft);
      try{
        const data=await api('/bounty/reports',submitted);if(profile()?.userId!==owner)return;if(draft?.requestKey===submitted.requestKey)draft=null;
        if(!button.isConnected){toast('Report received: '+data.report.id);return;}
        sheet(`<span class="dialog-icon">✓</span><h2>Report received.</h2><p>Your reference is <strong>${e(data.report.id)}</strong>. Status: Received. This confirms receipt, not validation or a reward.</p><button class="primary" id="report-finish">Back to Bug Bounty <span>↗</span></button>`,()=>{close();show();});
        $('#report-finish').onclick=()=>{close();show();};
      }catch(error){if(profile()?.userId===owner&&button.isConnected){$('#report-feedback').textContent=error.message;button.disabled=false;}}finally{submitting=false;}
    };
  }
  function detail(r){sheet(`<span class="kicker">${e(r.id)} · ${e(names[r.status]||r.status)}</span><h2>${e(r.title)}</h2><p>Submitted ${e(formatDate(r.createdAt))}<br>Suggested severity: ${e(r.severity)}</p><div class="report-detail"><h3>Steps to reproduce</h3><p class="preserve-lines">${e(r.steps)}</p><h3>Security impact</h3><p class="preserve-lines">${e(r.impact)}</p><h3>Review update</h3><p class="preserve-lines">${e(r.response||'Received. No review update yet.')}</p></div><button class="secondary" id="report-close">← Back to reports</button>`);$('#report-close').onclick=close;}
  function reset(){++request;draft=null;reports=[];}
  return {show,reset};
}
