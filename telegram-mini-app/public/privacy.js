export function createPrivacyController(onChange=()=>{}) {
  const dialog=document.createElement('dialog');
  dialog.className='privacy-dialog';dialog.setAttribute('aria-label','Privacy and safety');
  dialog.innerHTML='<button class="back-button privacy-back" type="button">← Back</button><div class="privacy-copy" aria-live="polite"></div>';
  document.body.append(dialog);
  const copy=dialog.querySelector('.privacy-copy');let loaded=false,loading=false;
  const close=()=>{dialog.close();onChange();};
  dialog.querySelector('button').onclick=close;
  dialog.addEventListener('close',onChange);
  async function open(){
    if(!dialog.open)dialog.showModal();onChange();
    if(loaded||loading)return;loading=true;copy.textContent='Loading privacy policy…';
    try{
      const response=await fetch('/privacy',{signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw Error();
      const doc=new DOMParser().parseFromString(await response.text(),'text/html');
      const main=doc.querySelector('main');if(!main)throw Error();
      main.querySelectorAll('header,script,link,a.secondary').forEach(e=>e.remove());
      copy.replaceChildren(...Array.from(main.childNodes));loaded=true;
    }catch{
      copy.textContent='Privacy policy could not load. ';
      const retry=document.createElement('button');retry.className='text-link';retry.textContent='Retry';retry.onclick=open;copy.append(retry);
    }finally{loading=false;}
  }
  document.addEventListener('click',event=>{
    const link=event.target.closest?.('a[href="/privacy"]');
    if(link){event.preventDefault();open();}
  });
  return {open,close,isOpen:()=>dialog.open};
}
