(() => {
  const form = document.getElementById('pro-brief');
  if (!form) return;
  const status = document.getElementById('pro-brief-status');
  const { attendees, riders } = form.elements;
  form.addEventListener('input', () => { riders?.setCustomValidity(''); status.textContent = ''; });
  form.addEventListener('submit', event => {
    event.preventDefault();
    riders?.setCustomValidity('');
    if (attendees?.value && riders && riders.valueAsNumber > attendees.valueAsNumber) {
      riders.setCustomValidity('Ce nombre ne peut pas dépasser le nombre de personnes présentes.');
    }
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const value = name => {
      const raw=String(data.get(name)||'').trim();
      return (name==='attendees'||name==='riders')&&raw==='0'?'':raw;
    };
    const rows = [['Nom et prénom','name'],['Entreprise ou organisation','company'],['E-mail','email'],['Téléphone','phone'],['Type de structure','structure'],['Type d’événement','kind'],['Ville ou lieu','place'],['Date envisagée','date'],['Personnes présentes','attendees'],['Personnes à raccompagner','riders']];
    const lines = rows.filter(([,field]) => value(field)).map(([label,field]) => label + ' : ' + (field === 'date' ? value(field).split('-').reverse().join('/') : value(field)));
    const body = lines.concat(['','Message :',value('message')]).join('\r\n');
    status.textContent = 'Vérifiez la demande dans votre messagerie, puis envoyez-la.';
    window.location.href = 'mailto:contact@onvousramene.fr?subject=' + encodeURIComponent(form.dataset.subject || 'Contact professionnel — site OVR') + '&body=' + encodeURIComponent(body);
  });
})();