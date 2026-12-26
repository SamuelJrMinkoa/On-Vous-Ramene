const customerPattern=/^cus_[A-Za-z0-9]+$/;
const sessionPattern=/^cs_live_[A-Za-z0-9]+$/;
const methods=new Set(['visa','mastercard','amex','discover','jcb','unionpay','diners']);
const scope='myovr_saved_card';
export function createCardService(stripe,origin,clock=Date.now){
 if(!['https://onvousramene.com','https://www.onvousramene.com'].includes(origin))throw Error('Invalid origin');
 const returnPage=origin+'/espace-personnel.html';
 function owned(customer){if(!customerPattern.test(customer||''))throw Error('Invalid customer');return customer;}
 async function createCustomer(userId){
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(userId||''))throw Error('Invalid owner');
  const record=await stripe.customers.create({description:'Compte myOVR'},{idempotencyKey:'myovr-live-customer-'+userId});
  if(record?.livemode!==true)throw Error('Live customer required');
  return owned(record.id);
 }
 async function start(id){
  const customer=owned(id);
  const session=await stripe.checkout.sessions.create({
   mode:'setup',customer,currency:'eur',payment_method_types:['card'],
   metadata:{scope},setup_intent_data:{metadata:{scope}},
   success_url:returnPage+'?stripe-card=verification&session_id={CHECKOUT_SESSION_ID}',
   cancel_url:returnPage+'?stripe-card=annulee',
  },{idempotencyKey:'myovr-live-card-'+customer+'-'+Math.floor(clock()/30000)});
  if(session?.livemode!==true||!sessionPattern.test(session.id||'')||typeof session.url!=='string'||new URL(session.url).origin!=='https://checkout.stripe.com')throw Error('Invalid live setup session');
  return session.url;
 }
 async function verify(id,sessionId){
  const customer=owned(id);
  if(typeof sessionId!=='string'||sessionId.length>200||!sessionPattern.test(sessionId))return false;
  const session=await stripe.checkout.sessions.retrieve(sessionId,{expand:['setup_intent.payment_method']});
  const intent=session?.setup_intent,pm=intent?.payment_method;
  return session?.livemode===true&&session.mode==='setup'&&session.status==='complete'&&session.customer===customer
   &&session.metadata?.scope===scope&&intent?.livemode===true&&intent.status==='succeeded'&&intent.customer===customer
   &&pm?.livemode===true&&pm.customer===customer&&pm.type==='card'&&/^\d{4}$/.test(pm.card?.last4||'');
 }
 async function list(id){
  const customer=owned(id);
  const records=await stripe.paymentMethods.list({customer,type:'card',limit:24});
  return records.data.filter(pm=>pm.livemode===true&&pm.customer===customer&&pm.type==='card'&&/^\d{4}$/.test(pm.card?.last4||''))
   .map(pm=>({brand:methods.has(pm.card.brand)?pm.card.brand:'card',last4:pm.card.last4}));
 }
 return {createCustomer,start,verify,list};
}
