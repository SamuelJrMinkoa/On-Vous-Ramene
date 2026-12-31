(() => {
  const valid = value => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value || '');
  const storageKey = 'myovr.checkout.return';
  const notice = text => {
    const node = document.getElementById('myovr-booking-confirmation');
    if (node) node.textContent = text;
  };
  const labels = {
    pending_online:'En attente du paiement sécurisé', checkout_open:'Paiement Stripe en cours', paid_online:'Réglé en ligne par carte',
    refund_review:'Remboursement à examiner par OVR', refund_partial:'Remboursement partiel', refunded:'Remboursé'
  };
  const messages = {
    paid_online:'Votre paiement est confirmé. Votre demande de réservation a bien été prise en compte.',
    expired:'La session Stripe est fermée. Vous pouvez reprendre le paiement en ligne.',
    processing:'Paiement en cours de vérification. Ne payez pas une seconde fois.',
    ineligible:'Le paiement en ligne n’est plus disponible pour cette demande.',
    unavailable:'Stripe est temporairement indisponible. Réessayez ou contactez OVR. Ne payez pas deux fois.',
    quote_changed:'Le tarif du trajet n’a pas pu être confirmé. Contactez OVR avant de régler.',
    not_found:'Impossible de retrouver ce paiement.',
    refund_review:'Ce paiement doit être examiné par OVR.'
  };
  let cache, returned = false;
  const invoke = async (client,action,bookingId) => {
    try {
      const {data,error} = await client.functions.invoke('myovr-stripe-checkout',{body:{action,bookingId}});
      return error || !data ? {status:'unavailable'} : data;
    } catch { return {status:'unavailable'}; }
  };
  function available(client,owner) {
    if (!cache || cache.owner !== owner || cache.until < Date.now()) {
      cache = {owner,until:Date.now()+15000,promise:invoke(client,'available').then(data=>data.available === true)};
    }
    return cache.promise;
  }
  function openCheckout(result,owner,bookingId,draft=false) {
    if (result?.status !== 'open' || !valid(bookingId)) return false;
    const url=new URL(result.url);
    if (url.origin!=='https://checkout.stripe.com' || url.username || url.password) return false;
    try {sessionStorage.setItem(storageKey,JSON.stringify({owner,id:bookingId,draft}));} catch {}
    location.assign(url.href);
    return true;
  }
  async function startBooking(client,owner,bookingId,draft=false) {
    if (!valid(bookingId)) return false;
    try { return openCheckout(await invoke(client,'start',bookingId),owner,bookingId,draft); }
    catch { return false; }
  }
  function showReservationConfirmation(row,method='online') {
    if(document.getElementById('myovr-reservation-success'))return;
    const isCash=method==='cash', assigned=['accepted','in_progress','completed'].includes(row?.status);
    const dialog=document.createElement('dialog');dialog.id='myovr-reservation-success';dialog.className='myovr-reservation-success';dialog.setAttribute('aria-labelledby','myovr-reservation-success-title');
    const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
    const content=el('div',null,'myovr-reservation-success-content');
    const close=el('button','×','myovr-reservation-success-close');close.type='button';close.setAttribute('aria-label','Fermer la confirmation');close.addEventListener('click',()=>dialog.close());
    const logo=el('img',null,'myovr-reservation-success-logo');logo.src='/assets/myovr_logo_grandpublic-white.png';logo.alt='myOVR';
    const art=el('img',null,'myovr-reservation-success-mascot');art.src='/assets/quokka-ovr-costume.png';art.alt='';
    const tag=el('p',isCash?'DEMANDE TRANSMISE':'PAIEMENT CONFIRMÉ','myovr-reservation-success-kicker');
    const title=el('h1',assigned?'Votre réservation est confirmée !':'Votre demande de réservation a bien été prise en compte !');title.id='myovr-reservation-success-title';
    const lead=el('p',assigned?'Vous retrouverez les informations de votre chauffeur dans Mes réservations.':'Nous recherchons votre chauffeur. Vous recevrez ses informations dès qu’il sera confirmé.','myovr-reservation-success-lead');
    const payment=el('p',isCash?'Le montant de votre course sera à régler en espèces lors de la prise en charge.':'Votre paiement par carte bancaire est confirmé.','myovr-reservation-success-payment');
    const ref=el('p',row?.reservation_number?'Réservation '+row.reservation_number:'','myovr-reservation-success-reference');ref.hidden=!row?.reservation_number;
    const action=el('button','Voir mes réservations','myovr-reservation-success-action');action.type='button';action.addEventListener('click',()=>{dialog.close();document.querySelector('[data-myovr-view="bookings"]')?.click();});
    content.append(close,logo,art,tag,title,lead,payment,ref,action);dialog.append(content);document.body.append(dialog);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    try{dialog.showModal();close.focus({preventScroll:true});}catch{dialog.remove();}
  }
  function returnStatus(client,owner) {
    if (returned) return;
    const url = new URL(location.href);
    const reason = url.searchParams.get('stripe_checkout');
    let entry;
    try {entry=JSON.parse(sessionStorage.getItem(storageKey));} catch {}
    if (!['return','cancel'].includes(reason) && !(entry?.owner===owner&&entry?.returnPending===true)) return;
    returned = true;
    url.searchParams.delete('stripe_checkout');
    history.replaceState(null,'',url);
    if (!entry || entry.owner !== owner || !valid(entry.id)) {
      notice('Consultez le statut du paiement dans Mes réservations.');
      return;
    }
    try{entry.returnPending=reason==='cancel'?false:true;sessionStorage.setItem(storageKey,JSON.stringify(entry));}catch{}
    const globalNotice=document.getElementById('myovr-notice');
    const banner=document.createElement('section');banner.id='myovr-payment-draft-notice';
    const feedback=document.createElement('p');feedback.setAttribute('role','status');
    const resume=document.createElement('button');resume.type='button';resume.className='myovr-button myovr-button-secondary';resume.textContent='Reprendre le paiement sécurisé';resume.hidden=true;
    banner.append(feedback,resume);globalNotice?.after(banner);
    const show=text=>{feedback.textContent=text;notice(text);};
    resume.addEventListener('click',async()=>{resume.disabled=true;const ok=await startBooking(client,owner,entry.id,entry.draft===true);if(!ok){show(messages.unavailable);resume.disabled=false;}});
    show('Vérification de votre paiement par Stripe…');
    void (async () => {
      for (let i=0;i<10;i++) {
        const response=await invoke(client,'status',entry.id);
        if (response.status !== 'processing' || i===9) {
          if (response.status === 'paid_online') {
            try {sessionStorage.removeItem(storageKey);localStorage.removeItem('myovr.payment.draft.'+owner);if(entry.draft) localStorage.removeItem('ovr-pending-trip');} catch {}
            // The payment status comes from Stripe via the authenticated server.
            // Read the same owner-scoped booking to distinguish an awaiting vs assigned chauffeur.
            try{
              const check=await client.from('customer_bookings').select('id,user_id,status,payment_status,reservation_number').eq('id',entry.id).eq('user_id',owner).maybeSingle();
              if(!check.error&&check.data?.payment_status==='paid_online'&&['pending_validation','under_review','accepted','in_progress','completed'].includes(check.data.status))showReservationConfirmation(check.data,'online');
              else if(check.error&&entry.draft===true)showReservationConfirmation({status:'pending_validation'},'online');
            }catch{if(entry.draft===true)showReservationConfirmation({status:'pending_validation'},'online');}
            await window.MyOVRRefreshBookings?.();
          } else if (['open','expired','pending_online','checkout_open'].includes(response.status)) {
            resume.hidden=false;
            try{entry.returnPending=false;sessionStorage.setItem(storageKey,JSON.stringify(entry));}catch{}
            await window.MyOVRRefreshBookings?.();
          }
          show(response.status==='open'?'Paiement non terminé. Votre nouvelle demande de course n’a pas été transmise à OVR. Vous pouvez reprendre le paiement.':messages[response.status] || labels[response.status] || messages.processing);
          if(entry.draft&&['unavailable','processing'].includes(response.status)) show('Paiement en cours de vérification. Consultez Mes réservations pour reprendre ou vérifier le paiement. Ne payez pas deux fois.');
          return;
        }
        await new Promise(resolve=>setTimeout(resolve,1500));
      }
    })();
  }
  function addControls(card,row,client,owner,enabled) {
    if (row.cash_booking_fixed === true || !valid(row.id) || !['pending_payment','pending_validation','under_review'].includes(row.status)) return;
    const draft=row.status==='pending_payment';
    const ongoing=row.payment_status==='checkout_open';
    const eligible=enabled && ['personal_return','vehicle_only'].includes(row.service_type) &&
      (draft?row.payment_status==='pending_online':row.payment_status==='due_on_site'&&['card_on_site','cash_on_site'].includes(row.payment_method)) &&
      Number.isInteger(row.estimated_price_cents) && row.estimated_price_cents>=50 && Date.parse(row.pickup_at)>Date.now()+45*60000;
    if (!ongoing && !eligible) return;
    const wrapper=document.createElement('div');
    wrapper.className='myovr-booking-actions';
    const feedback=document.createElement('p');
    feedback.className='myovr-notice';
    feedback.setAttribute('role','status');
    feedback.textContent=draft?'Votre demande n’est pas encore transmise à OVR. Terminez votre paiement sécurisé.':eligible?'Votre carte est débitée dès le paiement. Le paiement ne confirme pas votre course.':'Terminez ou fermez le paiement en cours.';
    const add=(label,action,css) => {
      const button=document.createElement('button');
      button.type='button';button.className=css;button.textContent=label;
      button.addEventListener('click',async ()=>{
        const buttons=wrapper.querySelectorAll('button');
        buttons.forEach(el=>{el.disabled=true;});
        feedback.textContent='Vérification auprès de Stripe…';
        try {
          const result=await invoke(client,action,row.id);
          if (action==='start' && result.status==='open') {
            if (!openCheckout(result,owner,row.id,draft)) throw new Error('Stripe');
            return;
          }
          feedback.textContent=messages[result.status] || labels[result.status] || messages.unavailable;
          if (!['processing','unavailable','ineligible','not_found','quote_changed'].includes(result.status)) {
            await window.MyOVRRefreshBookings?.();
            notice(feedback.textContent);
          }
        } catch { feedback.textContent=messages.unavailable; }
        finally {buttons.forEach(el=>{el.disabled=false;});}
      });
      wrapper.append(button);
    };
    const amount=(row.estimated_price_cents/100).toLocaleString('fr-FR',{style:'currency',currency:'EUR'});
    if (enabled) add(ongoing ? 'Reprendre le paiement Stripe' : 'Payer '+amount+' en ligne','start','myovr-button myovr-button-secondary');
    if (ongoing) {
      add('Vérifier le paiement','status','myovr-button');
      add('Fermer la session de paiement','abandon','myovr-button');
    }
    wrapper.append(feedback);
    card.append(wrapper);
  }
  window.MyOVRStripeCheckout={available,startBooking,returnStatus,addControls,labels,showReservationConfirmation};
})();
