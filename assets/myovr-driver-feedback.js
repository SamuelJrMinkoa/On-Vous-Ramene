(() => {
  'use strict';
  // This script runs first in the head. No fetch, persistence or analytics before removal.
  let token=null;
  try {
    const fragment=new URLSearchParams(location.hash.slice(1));
    const candidate=fragment.get('token');
    history.replaceState(null,'',location.pathname);
    if(candidate&&/^[a-f0-9]{64}$/.test(candidate))token=candidate;
  } catch { token=null; }
  // A second feedback link opened in the very same tab must start a fresh review.
  window.addEventListener('hashchange',()=>{if(location.hash)location.reload();});
  document.addEventListener('DOMContentLoaded',()=>{
    const el=id=>document.getElementById(id);
    const title=el('feedback-title'),status=el('feedback-status'),form=el('feedback-form'),stars=el('feedback-stars'),score=el('feedback-score'),submit=el('feedback-submit'),retry=el('feedback-retry'),thanks=el('feedback-thanks'),comment=el('feedback-comment'),counter=el('feedback-counter');
    let selected=0,busy=false;
    const label=(number)=>number.toLocaleString('fr-FR')+' sur 5';
    for(let i=1;i<=5;i++){
      const star=document.createElement('span');star.className='feedback-star';
      const glyph=document.createElement('span');glyph.className='feedback-star-glyph';glyph.textContent='★';glyph.setAttribute('aria-hidden','true');
      const fill=document.createElement('span');fill.className='feedback-star-fill';fill.textContent='★';fill.setAttribute('aria-hidden','true');
      star.append(glyph,fill);
      const values=i===1?[null,1]:[i-.5,i];
      for(const value of values){
        if(value===null){const space=document.createElement('label');space.className='feedback-star-half';space.htmlFor='feedback-rating-1';space.title=label(1);star.append(space);continue;}
        const radio=document.createElement('input');radio.type='radio';radio.name='rating';radio.required=true;radio.value=String(value);radio.id='feedback-rating-'+String(value).replace('.','-');
        const target=document.createElement('label');target.className='feedback-star-half';
        target.htmlFor=radio.id;target.title=label(value);
        radio.setAttribute('aria-label',label(value));
        radio.addEventListener('change',()=>{selected=value;updateStars(selected);});
        star.append(radio,target);
      }
      stars.append(star);
    }
    function updateStars(value){
      [...stars.children].forEach((item,index)=>item.querySelector('.feedback-star-fill').style.setProperty('--fill',Math.max(0,Math.min(1,value-index))*100+'%'));
      score.textContent=value?label(value):'Sélectionnez une note';
      submit.disabled=busy||!selected;
    }
    comment.addEventListener('input',()=>{counter.textContent=comment.value.length+' / 1500';});
    function unavailable(){
      token=null;form.hidden=true;retry.hidden=true;thanks.hidden=true;
      title.textContent='Lien d’avis indisponible';
      status.textContent='Ce lien est invalide, a expiré ou n’est plus disponible.';
    }
    function completed(isFresh){
      token=null;form.hidden=true;retry.hidden=true;comment.value='';
      title.textContent=isFresh?'Merci d’avoir participé à cette notation':'Votre avis a déjà été enregistré';
      status.textContent=isFresh?'Votre avis a bien été enregistré. Merci pour votre confiance.':'Merci pour votre avis. Vous ne pouvez noter votre trajet qu’une seule fois.';
      thanks.hidden=false;
    }
    async function request(action){
      const config=window.OVR_SUPABASE_CONFIG;
      if(!token||!config?.url||!config?.anonKey)throw Error('missing configuration');
      const endpoint=new URL('/rest/v1/rpc/ovr_public_driver_feedback',config.url);
      if(endpoint.protocol!=='https:'||endpoint.hostname!=='wipiaowobcylrqqcpmlt.supabase.co')throw Error('invalid configuration');
      const headers={'Content-Type':'application/json','apikey':config.anonKey};
      if(config.anonKey.startsWith('eyJ'))headers.Authorization='Bearer '+config.anonKey;
      const response=await fetch(endpoint.href,{method:'POST',headers,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',body:JSON.stringify({p_token:token,p_action:action,p_rating:action==='submit'?selected:null,p_comment:action==='submit'?comment.value.trim()||null:null})});
      if(!response.ok)throw Error('service unavailable');
      return response.json();
    }
    async function start(){
      if(busy)return;
      if(!token)return unavailable();
      busy=true;retry.hidden=true;status.textContent='Vérification de votre lien…';
      try{
        const result=await request('get');
        if(result?.state==='submitted')return completed(false);
        if(result?.state==='unavailable')return unavailable();
        if(result?.state!=='available'||typeof result.first_name!=='string'||!result.first_name.trim()||result.first_name.length>80)throw Error('invalid response');
        title.textContent='Comment s’est passé votre trajet avec '+result.first_name.trim()+' ?';
        status.textContent='Votre avis nous aide à améliorer chacun de vos retours.';
        form.hidden=false;
      }catch{title.textContent='Votre avis compte';status.textContent='La vérification n’a pas abouti. Réessayez dans quelques instants.';retry.hidden=false;}
      finally{busy=false;updateStars(selected);}
    }
    retry.addEventListener('click',()=>void start());
    form.addEventListener('submit',async event=>{
      event.preventDefault();if(busy||!selected||!token)return;
      if(comment.value.length>1500)return;
      busy=true;submit.disabled=true;submit.textContent='Enregistrement…';status.textContent='Enregistrement de votre avis…';
      try{
        const result=await request('submit');
        if(result?.state==='submitted')return completed(true);
        if(result?.state==='unavailable')return unavailable();
        throw Error('invalid response');
      }catch{status.textContent='Votre avis n’a pas pu être confirmé. Réessayez : il ne pourra pas être enregistré deux fois.';}
      finally{busy=false;submit.textContent='Enregistrer mon avis';updateStars(selected);}
    });
    void start();
  },{once:true});
})();
