(() => {
  // Exception on new reservation requests; 2 January 2027 at 00:00 Europe/Paris.
  const endsAt = Date.parse('2027-01-02T00:00:00+01:00');
  const hours = (now = Date.now()) => now < endsAt ? 1 : 2;
  const words = (now = Date.now()) => hours(now) === 1 ? 'une heure' : 'deux heures';
  window.OVRBookingLeadTime = Object.freeze({ hours, words, endsAt });
  let previous;
  function sync() {
    const current = hours();
    document.querySelectorAll('[data-myovr-lead-time]').forEach(el => { el.textContent = words(); });
    document.querySelectorAll('[data-myovr-lead-notice]').forEach(el => { el.hidden = current !== 1; });
    if (previous !== undefined && previous !== current) window.dispatchEvent(new Event('ovr:booking-lead-time-changed'));
    previous = current;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',sync,{once:true}); else sync();
  document.addEventListener('visibilitychange',sync);
  const remaining = endsAt-Date.now(); if (remaining > 0) setTimeout(sync, remaining + 25);
})();
