(() => {
  'use strict';
  const qs = new URLSearchParams(location.search);
  const fromCard = qs.get('carte') === 'verification';
  const fromPayment = qs.get('paiement') === 'verification';
  if (!(qs.get('stripe-test') === '1' || fromCard || fromPayment)) return;
  const client = window.ovrSupabase;
  if (!client) return;
  const ids = ['session_id', 'carte', 'paiement'];
  const sessionId = qs.get('session_id');
  async function call(action, input = {}) {
    const {data, error} = await client.functions.invoke('myovr-stripe-sandbox', {body: {action, ...input}});
    if (error || !data) throw new Error('test unavailable');
    return data;
  }
  function openStripe(url) {
    const next = new URL(url);
    if (next.origin !== 'https://checkout.stripe.com') throw new Error('invalid checkout');
    location.assign(next.href);
  }
  function button(label, fn, status) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'myovr-button myovr-button-secondary'; b.textContent = label;
    b.addEventListener('click', async () => {
      if(b.disabled)return;
      b.disabled = true;
      status.textContent = 'Vérification…';
      try { await fn(); } catch { status.textContent = 'Le test Stripe est indisponible. Aucun paiement réel n’a été effectué.'; }
      finally { b.disabled = false; }
    });
    return b;
  }
  function showCards(rows) {
    const list=document.createElement('div');list.className='myovr-saved-cards';
    for (const card of rows) {
      if (!/^[0-9]{4}$/.test(card?.last4 || '')) continue;
      const brand=({visa:'Visa',mastercard:'Mastercard',amex:'American Express',discover:'Discover',jcb:'JCB',unionpay:'UnionPay',diners:'Diners Club'})[card.brand]||'Carte bancaire';
      const visual=document.createElement('div');visual.className='myovr-saved-card'+(card.brand==='visa'?' is-visa':card.brand==='mastercard'?' is-mastercard':'');
      visual.setAttribute('aria-label',brand+' se terminant par '+card.last4);
      const wordMark=document.createElement('strong');wordMark.className='myovr-saved-card-network';wordMark.textContent=brand;
      const chip=document.createElement('span');chip.className='myovr-saved-card-chip';chip.setAttribute('aria-hidden','true');
      const masked=document.createElement('p');masked.className='myovr-saved-card-digits';masked.textContent='••••  ••••  ••••  '+card.last4;
      const caption=document.createElement('span');caption.textContent='CARTE ENREGISTRÉE';caption.className='myovr-saved-card-label';
      visual.append(caption,chip,masked,wordMark);list.append(visual);
    }
    return list;
  }
  let attached = false;
  async function mount(session) {
    if (!session || attached) return;
    attached = true;
    try {
      const {cards} = await call('cards.list');
      if(!Array.isArray(cards))return;
      const saved = cards.map(c => c.brand.toUpperCase() + ' •••• ' + c.last4).join(' · ');
      const account = document.querySelector('[data-myovr-panel="payments"]');
      const booking = document.querySelector('.myovr-payment-options');
      const dashboard = document.querySelector('#account-dashboard');
      if (!account || !booking || !dashboard) return;
      const status = document.createElement('p'); status.className = 'myovr-notice'; status.setAttribute('role','status');
      const shared = document.createElement('p');shared.setAttribute('role','status');
      dashboard.prepend(status);
      const card = document.createElement('article');
      card.className = 'myovr-card'; const title = document.createElement('h2'); title.textContent = 'Carte bancaire · mode test';
      const p = document.createElement('p'); p.textContent = saved || 'Aucune carte enregistrée. Ajouter une carte de test ne déclenche aucun débit.';
      const cardList=showCards(cards); if(cards.length)p.textContent='Votre carte est prête pour votre prochain paiement.';
      const addCard=button('Ajouter une carte de test', async () => openStripe((await call('cards.add',{requestId:crypto.randomUUID()})).url),status);
      addCard.dataset.myovrStripeTestCardAdd='';
      card.append(title,p,cardList,addCard);
      const heading=account.querySelector('[data-myovr-payment-heading]');
      if(heading)heading.after(card);else account.prepend(card);
      const payment = document.createElement('section');
      payment.className = 'myovr-card'; const payTitle = document.createElement('h3'); payTitle.textContent = 'Payer maintenant · mode test';
      const help = document.createElement('p'); help.textContent = (saved || 'Saisissez une carte de test dans Stripe.') + ' Tarif fictif : 14,90 €. Aucune course réelle ne sera créée.';
      payment.append(payTitle,help,button('Payer 14,90 € en test',async () => {
        const key='myovr-stripe-test-fixture';let id=sessionStorage.getItem(key);if(!id){id=crypto.randomUUID();sessionStorage.setItem(key,id);}
        openStripe((await call('start',{fixtureId:id})).checkoutUrl);
      },status),shared);
      booking.after(payment);
      const fullTest=payment.cloneNode(false);
      fullTest.append(payTitle.cloneNode(true),help.cloneNode(true),button('Lancer le paiement fictif',async () => {
        const key='myovr-stripe-test-fixture';let id=sessionStorage.getItem(key);if(!id){id=crypto.randomUUID();sessionStorage.setItem(key,id);}
        openStripe((await call('start',{fixtureId:id})).checkoutUrl);
      },status));
      account.insertBefore(fullTest,card.nextSibling);
      if (fromCard && sessionId) {
        const data = await call('cards.confirm',{sessionId});cardList.replaceChildren(...showCards(data.cards).children);p.textContent = 'Votre carte est prête pour votre prochain paiement.';
        status.textContent = 'Carte de test enregistrée. Aucun débit.';
      }
      if (fromPayment && sessionId) {
        const result = await call('status',{sessionId});
        status.textContent = result.state === 'paid_pending_ovr'
          ? 'Paiement test reçu. La course de test reste en attente de validation par OVR.'
          : 'Confirmation Stripe en cours. Rechargez la page pour vérifier le statut.';
        if(result.state !== 'paid_pending_ovr') return;
      }
      if (fromCard || fromPayment) {
        const url=new URL(location.href);ids.forEach(k=>url.searchParams.delete(k));url.searchParams.set('stripe-test','1');history.replaceState(null,'',url);
      }
    } catch {attached = false;}
  }
  client.auth.getSession().then(({data})=>mount(data?.session)).catch(()=>{});
  client.auth.onAuthStateChange((event,session)=>{if(event==='SIGNED_IN')setTimeout(()=>mount(session),0);});
})();