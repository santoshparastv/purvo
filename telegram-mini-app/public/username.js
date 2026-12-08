// Availability is advisory; the server claims the name atomically when saving.
export function watchUsername({input,status,buttons,api,delay=300,optional=false,fallback=''}){
  let timer,sequence=0,checked='',available=false;
  const value=()=>input.value.trim().replace(/^@/,'').toLowerCase();
  const block=()=>buttons.forEach(button=>button.disabled=true);
  function show(message,ok=false){
    status.textContent=message;status.dataset.state=ok?'available':'unavailable';
    input.setAttribute('aria-invalid',String(!ok));
  }
  async function check(){
    clearTimeout(timer);
    const username=value(),request=++sequence;checked='';available=false;block();
    if(!username&&optional){checked='';available=true;show(fallback?'We’ll use @'+fallback+'.':'A unique username will be created for you.',true);buttons.forEach(b=>b.disabled=false);return true;}
    if(!/^[a-z][a-z0-9_]{3,31}$/.test(username)){show('Use 4–32 letters, numbers or underscores, starting with a letter.');return false;}
    status.textContent='Checking username…';status.dataset.state='checking';input.removeAttribute('aria-invalid');
    try{
      const result=await api('/account/username?value='+encodeURIComponent(username));
      if(request!==sequence||!input.isConnected||value()!==username)return false;
      checked=username;available=result.available===true;show(result.message,available);
      buttons.forEach(button=>button.disabled=!available);return available;
    }catch{
      if(request===sequence&&input.isConnected){show('Could not check. Edit the name or tap Retry.');}
      return false;
    }
  }
  input.addEventListener('input',()=>{
    sequence++;checked='';available=false;clearTimeout(timer);block();
    status.textContent='Checking username…';status.dataset.state='checking';
    timer=setTimeout(()=>{void check();},delay);
  });
  block();if(value()||optional)void check();else status.textContent='Choose a unique username to continue.';
  return {
    check,
    ensure:async()=>{if(checked===value()&&available)return true;return check();},
    refreshButtons:()=>buttons.forEach(button=>button.disabled=!(checked===value()&&available)),
    dispose:()=>{clearTimeout(timer);sequence++;}
  };
}
