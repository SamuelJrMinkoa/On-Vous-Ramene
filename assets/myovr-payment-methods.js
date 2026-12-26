(() => {
  const panel=document.querySelector('[data-myovr-panel="payments"]');
  const dialog=panel?.querySelector('#myovr-add-payment-dialog');
  const client=window.ovrSupabase;
  if(!dialog?.showModal||!client)return;
  const opener=panel.querySelector('[data-myovr-add-payment]');
  const launch=dialog.querySelector('[data-myovr-launch-card-test]');
  const notice=dialog.querySelector('[data-myovr-card-test-availability]');
  const status=panel.querySelector('[data-myovr-saved-card-status]');
  const list=panel.querySelector('[data-myovr-saved-cards]');
  const url=new URL(location.href);
  const testMode=url.searchParams.get('stripe-test')==='1'||url.searchParams.has('carte')||url.searchParams.has('paiement');
  const result=url.searchParams.get('stripe-card');
  const sessionId=url.searchParams.get('session_id');
  const testButton=()=>panel.querySelector('[data-myovr-stripe-test-card-add]');
  let turn=0,busy=false,returnHandled=false;
  const brands={visa:'Visa',mastercard:'Mastercard',amex:'American Express',discover:'Discover',jcb:'JCB',unionpay:'UnionPay',diners:'Diners Club'};
  function render(cards){
    list.replaceChildren();
    for(const item of Array.isArray(cards)?cards:[]){
      if(!/^\d{4}$/.test(item?.last4||''))continue;
      const name=Object.hasOwn(brands,item.brand)?brands[item.brand]:'Carte bancaire';
      const card=document.createElement('div');card.className='myovr-saved-card';
      if(item.brand==='visa'||item.brand==='mastercard')card.classList.add('is-'+item.brand);
      card.setAttribute('aria-label',name+' se terminant par '+item.last4);
      const digits=document.createElement('p');digits.className='myovr-saved-card-digits';digits.textContent='••••  ••••  ••••  '+item.last4;
      const brand=document.createElement('strong');brand.className='myovr-saved-card-network';brand.textContent=name;
      const label=document.createElement('span');label.className='myovr-saved-card-label';label.textContent='CARTE ENREGISTRÉE';
      const chip=document.createElement('span');chip.className='myovr-saved-card-chip';chip.setAttribute('aria-hidden','true');
      card.append(label,chip,digits,brand);list.append(card);
    }
  }
  async function call(action,extra={}){
    const {data,error}=await client.functions.invoke('myovr-stripe-cards',{body:{action,...extra}});
    if(error||!data)throw Error('card_setup_unavailable');
    return data;
  }
  function showTest(){
    launch.hidden=!testButton();launch.textContent='Ajouter une carte de test';
    notice.textContent=testButton()?'Mode test uniquement. N’utilisez pas de vraie carte.':'Le test Stripe est indisponible sur ce compte.';
  }
  async function refresh(){
    if(testMode){showTest();return;}
    const generation=++turn;launch.hidden=true;notice.textContent='Vérification de la disponibilité…';
    try{
      const data=await call('list');
      if(generation!==turn)return;
      launch.hidden=data.available!==true;
      notice.textContent=data.available===true?'Enregistrement sécurisé chez Stripe, sans débit.':'L’enregistrement des cartes n’est pas encore activé.';
      render(data.cards);
      if(!result||!returnHandled)status.textContent=data.available===true
        ?(list.childElementCount?'Seuls le réseau et les quatre derniers chiffres sont affichés.':'Aucune carte enregistrée.')
        :'L’enregistrement des cartes n’est pas encore activé.';
    }catch{if(generation===turn){notice.textContent='Le service est momentanément indisponible. Réessayez.';if(!returnHandled)status.textContent=notice.textContent;}}
  }
  opener.addEventListener('click',()=>{if(!dialog.open){dialog.showModal();void refresh();}});
  launch.addEventListener('click',async()=>{
    if(busy)return;
    if(testMode){const button=testButton();if(button&&!button.disabled){dialog.close();button.click();}return;}
    busy=true;launch.disabled=true;notice.textContent='Ouverture de la page sécurisée de Stripe…';
    try{
      const data=await call('add');
      if(data.available!==true)throw Error('unavailable');
      const target=new URL(data.url);
      if(target.origin!=='https://checkout.stripe.com')throw Error('redirect');
      location.assign(target.href);
    } catch{notice.textContent='Impossible d’ouvrir Stripe. Aucun paiement effectué. Réessayez.';}
    finally{busy=false;launch.disabled=false;}
  });
  if(testMode)new MutationObserver(records=>{if(dialog.open&&records.some(r=>!dialog.contains(r.target)))showTest();}).observe(panel,{subtree:true,childList:true});
  dialog.addEventListener('close',()=>opener.focus());
  window.addEventListener('myovr:view-changed',event=>{if(event.detail?.view==='payments'&&!returnHandled)void refresh();});
  window.addEventListener('myovr:ready',async()=>{
    if(testMode||returnHandled||!['verification','annulee'].includes(result))return;
    returnHandled=true;
    document.querySelector('.myovr-nav [data-myovr-view="payments"]')?.click();
    if(result==='verification'&&sessionId){
      try{
        const data=await call('confirm',{sessionId});
        if(data.available!==true)throw Error('unavailable');
        render(data.cards);
        status.textContent='Carte enregistrée. Aucun montant n’a été débité par OVR.';
      } catch{status.textContent='La carte n’a pas pu être confirmée. Réessayez ou vérifiez vos cartes enregistrées.';returnHandled=false;return;}
    } else if(result==='annulee'){status.textContent='Ajout de carte annulé. Aucun débit.';}
    else{status.textContent='La confirmation Stripe est incomplète. Vérifiez vos cartes enregistrées.';}
    url.searchParams.delete('stripe-card');url.searchParams.delete('session_id');
    history.replaceState(null,'',url);
  });
})();
