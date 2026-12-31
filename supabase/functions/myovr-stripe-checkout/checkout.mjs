export const idOK = (id) => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
export const sessionOK = (id) => typeof id === 'string' && /^cs_(test|live)_[A-Za-z0-9]{8,180}$/.test(id);
const piOK = (id) => typeof id === 'string' && /^pi_[A-Za-z0-9]{8,180}$/.test(id);

export function createCheckoutService({stripe, db, live, base, expectedAccount, now = Date.now}) {
  const rpc = async (name, args) => {
    const { data, error } = await db.rpc(name, args);
    if (error) {
      if (['P0002','22023','23514','42501'].includes(error.code)) return null;
      throw new Error('database');
    }
    return data;
  };
  const lookup = (bookingId, userId) => rpc('myovr_stripe_checkout_lookup',{ p_booking:bookingId,p_user:userId });
  const hosted = (value) => {
    const url = new URL(value);
    if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password) throw new Error('checkout_url');
    return url.href;
  };
  const verify = (session, attempt) => {
    if (!sessionOK(session.id) || !session.id.startsWith(live ? 'cs_live_' : 'cs_test_') ||
        session.livemode !== live || session.mode !== 'payment' ||
        session.metadata?.myovr_attempt !== attempt.attempt_id ||
        session.client_reference_id !== attempt.attempt_id ||
        session.currency !== 'eur' || session.amount_total !== attempt.amount_cents ||
        (attempt.session_id && attempt.session_id !== session.id)) throw new Error('checkout_mismatch');
  };
  const reconcile = async (session, attempt) => {
    verify(session,attempt);
    if (session.status === 'complete' && session.payment_status === 'paid' && piOK(session.payment_intent)) {
      return await rpc('myovr_stripe_checkout_settle', {
        p_attempt:attempt.attempt_id,p_session:session.id,p_payment_intent:session.payment_intent,p_amount:session.amount_total
      }) || { status:'processing' };
    }
    if (session.status === 'expired' && attempt.session_id === session.id && session.payment_status === 'unpaid') {
      return await rpc('myovr_stripe_checkout_expire', { p_attempt:attempt.attempt_id,p_session:session.id }) || { status:'processing' };
    }
    return { status:'processing' };
  };
  const ensureSession = async (attempt) => {
    if (attempt.session_id) return stripe.checkout.sessions.retrieve(attempt.session_id);
    const anchor = new Date(attempt.created_at).getTime();
    if (!Number.isFinite(anchor) || now() - anchor > 120_000) throw new Error('checkout_creation_review');
    const page = base + '/espace-personnel?stripe_checkout=';
    const session = await stripe.checkout.sessions.create({
      mode:'payment', client_reference_id:attempt.attempt_id, currency:'eur', locale:'fr',
      expires_at:Math.floor(anchor / 1000) + 35 * 60, payment_method_types:['card'],
      success_url:page+'return#view=bookings',
      cancel_url:page+'cancel#view=bookings',
      metadata:{myovr_attempt:attempt.attempt_id},
      payment_intent_data:{capture_method:'automatic',metadata:{myovr_attempt:attempt.attempt_id},description:'Course myOVR '+attempt.reservation_number},
      line_items:[{quantity:1,price_data:{currency:'eur',unit_amount:attempt.amount_cents,product_data:{name:'Course myOVR '+attempt.reservation_number}}}]
    }, { idempotencyKey:'myovr-checkout-'+attempt.attempt_id });
    verify(session,attempt);
    const attached = await rpc('myovr_stripe_checkout_attach',{p_attempt:attempt.attempt_id,p_session:session.id});
    if (attached !== true) throw new Error('checkout_link');
    attempt.session_id = session.id;
    return session;
  };
  return {
    async checkAccount(requireCharges = true) {
      const account = await stripe.accounts.retrieve();
      return account.id === expectedAccount && (!requireCharges || account.charges_enabled === true);
    },
    async start(bookingId,userId) {
      const attempt = await rpc('myovr_stripe_checkout_begin',{p_booking:bookingId,p_user:userId});
      if (!attempt) return { status:'ineligible' };
      const session = await ensureSession(attempt);
      verify(session,attempt);
      if (session.status === 'open' && session.url) return { status:'open',url:hosted(session.url) };
      return reconcile(session,attempt);
    },
    async status(bookingId,userId,abandon = false) {
      const attempt = await lookup(bookingId,userId);
      if (!attempt) return { status:'not_found' };
      if (attempt.state !== 'open') return { status:attempt.state };
      if (!attempt.session_id) return abandon ? (await rpc('myovr_stripe_checkout_expire',{p_attempt:attempt.attempt_id,p_session:null}) || { status:'processing' }) : { status:'processing' };
      let session = await stripe.checkout.sessions.retrieve(attempt.session_id);
      verify(session,attempt);
      if (abandon && session.status === 'open') {
        try { session = await stripe.checkout.sessions.expire(attempt.session_id); }
        catch { session = await stripe.checkout.sessions.retrieve(attempt.session_id); }
      }
      return reconcile(session,attempt);
    },
    async event(event) {
      if (event.livemode !== live || (event.account && event.account !== expectedAccount)) throw new Error('webhook_mode');
      if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') {
        const session = event.data.object;
        if (!idOK(session.metadata?.myovr_attempt)) return;
        const attempt = await rpc('myovr_stripe_checkout_webhook_lookup',{p_attempt:session.metadata.myovr_attempt});
        if (!attempt || attempt.session_id !== session.id) throw new Error('checkout_link');
        // Always retrieve current state; webhook deliveries can be delayed, repeated or out of order.
        await reconcile(await stripe.checkout.sessions.retrieve(session.id),attempt);
      }
      if (event.type === 'charge.refunded' || event.type === 'refund.updated') {
        const intent = event.data.object.payment_intent;
        if (!piOK(intent)) return;
        const payment = await stripe.paymentIntents.retrieve(intent,{expand:['latest_charge']});
        const charge = payment.latest_charge;
        if (!idOK(payment.metadata?.myovr_attempt) || !charge || typeof charge !== 'object' ||
            charge.livemode !== live || charge.currency !== 'eur') return;
        let refunded = 0;
        for await (const refund of stripe.refunds.list({charge:charge.id,limit:100})) {
          if (refund.status === 'succeeded' && refund.currency === 'eur') refunded += refund.amount;
        }
        if (refunded > 0) {
          const updated = await rpc('myovr_stripe_checkout_refund_sync',{
            p_attempt:payment.metadata.myovr_attempt,p_payment_intent:intent,p_refunded:refunded
          });
          if (updated !== true) throw new Error('refund_sync');
        }
      }
    },
  };
}
