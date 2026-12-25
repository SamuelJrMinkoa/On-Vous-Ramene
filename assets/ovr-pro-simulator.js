(() => {
  'use strict';
  // Snapshot of the current OVR Club four-hour mobilisation grid on 2026-12-25.
  // Refresh alongside changes to that tariff grid; do not extrapolate missing packages.
  const amounts = Object.freeze({"2":34900,"3":49900,"4":59900,"5":74900,"6":89900,"7":104900,"8":114900,"9":139900,"10":154900});
  const form = document.querySelector('#pro-event-estimate');
  if (!form) return;
  const output = document.querySelector('#pro-sim-output');
  const price = document.querySelector('#pro-sim-price');
  const ttc = document.querySelector('#pro-sim-ttc');
  const vatRate = 20; // Same rate as the Club mobilisation quote.
  const { eventType, attendees, riders } = form.elements;
  const initial = output.textContent;
  const euro = new Intl.NumberFormat('fr-FR', { style:'currency', currency:'EUR', maximumFractionDigits:2, minimumFractionDigits:0 });
  const euroTtc = new Intl.NumberFormat('fr-FR', { style:'currency', currency:'EUR' });
  form.addEventListener('input', () => {
    riders.setCustomValidity('');
    price.hidden = true;
    price.textContent = '';
    ttc.hidden = true;
    ttc.textContent = '';
    output.textContent = initial;
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    riders.setCustomValidity('');
    if (!form.reportValidity()) return;
    const present = attendees.valueAsNumber;
    const expected = riders.valueAsNumber;
    if (expected > present) {
      riders.setCustomValidity('Le nombre de personnes à raccompagner ne peut pas dépasser le nombre de personnes présentes.');
      riders.reportValidity();
      return;
    }
    const count = window.OVRClubStaffing?.forCourses(expected);
    output.textContent = count
      ? `${eventType.value} · ${expected} trajet${expected > 1 ? 's' : ''} prévu${expected > 1 ? 's' : ''} · ${count} chauffeurs estimés`
      : 'Ce volume nécessite une étude avec OVR pour dimensionner l’équipe.';
    const amount = count ? amounts[count] : undefined;
    price.textContent = amount == null ? 'Sur devis' : `À partir de ${euro.format(amount/100)} HT`;
    ttc.textContent = amount == null ? '' : `À partir de ${euroTtc.format((amount + Math.round(amount * vatRate / 100))/100)} TTC`;
    ttc.hidden = amount == null;
    price.hidden = false;
  });
})();
