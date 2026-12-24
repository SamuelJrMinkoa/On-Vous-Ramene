(() => {
  const panel = document.querySelector('.club-enterprise-settings');
  if (!panel) return;
  const tabs = Array.from(panel.querySelectorAll('[role=tab]'));
  const find = (name) => panel.querySelector(name);
  const stateTasks = find('[data-club-setting-task-feedback]');
  const forms = [...panel.querySelectorAll('#business-form')];
  const baseline = new WeakMap();
  const dirty = new WeakSet();
  let context = null, active = 0, generation = 0;
  const statusLabels = {
    approved: ['Validée', 'Votre entreprise peut transmettre des demandes de prestation.'],
    pending: ['En attente de validation', 'OVR doit examiner votre dossier avant la transmission des demandes.'],
    rejected: ['Non validée', 'Contactez OVR pour connaître la suite à donner à votre dossier.'],
    suspended: ['Suspendue', 'Les nouvelles demandes de prestation sont désactivées.'],
    needs_information: ['Complément demandé', 'OVR attend des informations pour étudier votre dossier.'],
    missing: ['Entreprise à renseigner', 'Renseignez les informations de votre entreprise avant de continuer.'],
  };
  function display(form, data, force = false) {
    baseline.set(form, data || {});
    if (force) dirty.delete(form);
    if (!dirty.has(form)) for (const element of form.querySelectorAll('input[name]')) element.value = data?.[element.name] ?? '';
  }
  function feedback(form, value, error = false) {
    const target = form?.querySelector('[data-club-form-feedback]');
    if (!target) return;
    target.textContent = value;
    target.classList.toggle('is-error', error);
  }
  forms.forEach(form => {
    form.addEventListener('input', () => dirty.add(form));
    form.querySelector('[data-club-cancel]')?.addEventListener('click', () => {
      display(form, baseline.get(form), true);
      feedback(form, 'Les modifications non enregistrées ont été annulées.');
    });
  });
  const accountId = find('[data-club-account-id]');
  const copy = find('[data-club-copy-account-id]');
  copy.addEventListener('click', async () => {
    if (!accountId.value) return;
    const target = find('[data-club-copy-feedback]');
    try {
      await navigator.clipboard.writeText(accountId.value);
      target.textContent = 'Identifiant copié.';
    } catch {
      accountId.focus();
      accountId.select();
      target.textContent = 'L’identifiant est sélectionné. Copiez-le depuis le champ.';
    }
  });
  function list(target, items, empty) {
    target.replaceChildren(...(items.length ? items : [empty]).map(text => {
      const row = document.createElement('li');
      row.textContent = text;
      return row;
    }));
  }
  async function loadTasks() {
    if (!context?.user?.id) return;
    const current = ++generation;
    const { client, user, business, emailVerified } = context;
    const activeList = find('[data-club-setting-tasks-active]'), doneList = find('[data-club-setting-tasks-done]');
    stateTasks.textContent = 'Actualisation des tâches…';
    try {
      const [onboarding, docs] = await Promise.all([
        client.from('professional_onboarding').select('status,answers').eq('user_id', user.id).maybeSingle(),
        business?.id ? client.from('business_document_requests').select('status').eq('owner_id', user.id)
          .eq('business_id', business.id).in('status', ['requested','submitted','reviewed']).order('created_at', { ascending: false }).limit(50)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (current !== generation) return;
      const todo = [], done = [];
      if (emailVerified) done.push('Adresse e-mail confirmée');
      if (!onboarding.error && onboarding.data?.status === 'in_progress') todo.push('Questionnaire professionnel à terminer');
      if (!onboarding.error && onboarding.data?.status === 'completed') done.push('Questionnaire professionnel terminé');
      if (business?.status === 'pending') todo.push('Validation de l’entreprise en cours chez OVR');
      if (business?.status === 'approved') done.push('Entreprise validée par OVR');
      const count = status => !docs.error && Array.isArray(docs.data) ? docs.data.filter(row => row.status === status).length : 0;
      const labels = [['requested','document à transmettre','documents à transmettre',todo],
        ['submitted','document transmis, en cours d’examen','documents transmis, en cours d’examen',todo],
        ['reviewed','document examiné par OVR','documents examinés par OVR',done]];
      labels.forEach(([key,singular,plural,target]) => {
        const n = count(key);
        if (n) target.push(n + ' ' + (n === 1 ? singular : plural));
      });
      const partial = onboarding.error || docs.error;
      list(activeList, todo, partial ? 'Certaines tâches n’ont pas pu être vérifiées.' : 'Aucune tâche active.');
      list(doneList, done, partial ? 'Certaines tâches n’ont pas pu être vérifiées.' : 'Aucune tâche terminée.');
      stateTasks.textContent = partial ? 'Les informations disponibles sont affichées. Certaines tâches n’ont pas pu être chargées.' : '';
      const sector = onboarding.data?.answers?.sector;
      find('[data-club-setting-sector]').textContent = onboarding.error ? 'Secteur indisponible pour le moment' : typeof sector === 'string' && sector.trim() ? sector.trim() : 'Non renseigné';
    } catch {
      if (current === generation) {
        list(activeList, [], 'Tâches indisponibles pour le moment.');
        list(doneList, [], 'Tâches indisponibles pour le moment.');
        stateTasks.textContent = 'Actualisation impossible.';
      }
    }
  }
  function select(index, focus = false) {
    active = index;
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = i !== index;
    });
    if (focus) tabs[index].focus();
    if (index > 0) void loadTasks();
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(index));
    tab.addEventListener('keydown', event => {
      const dest = ({ ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 })[event.key];
      if (dest !== undefined) { event.preventDefault(); select(dest, true); }
    });
  });
  function hydrate({ client, user, profile, business }) {
    const identityChanged = context?.user?.id !== user.id;
    if (identityChanged) {
      ++generation;
      find('[data-club-setting-sector]').textContent = 'Non renseigné';
      find('[data-club-copy-feedback]').textContent = '';
      list(find('[data-club-setting-tasks-active]'), [], 'En attente de chargement.');
      list(find('[data-club-setting-tasks-done]'), [], 'En attente de chargement.');
    }
    const emailVerified = Boolean(user.email_confirmed_at || user.confirmed_at);
    context = { client, user, business, emailVerified };
    find('[data-club-account-name]').textContent = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || 'Non renseigné';
    find('[data-club-account-email]').textContent = user.email || profile?.email || 'Non renseigné';
    find('[data-club-account-phone]').textContent = profile?.phone || 'Non renseigné';
    display(find('#business-form'), business, identityChanged);
    accountId.value = user.id;
    copy.disabled = false;
    find('[data-club-setting-account-state]').textContent = profile?.account_status === 'suspended' ? 'Suspendu' : profile?.account_status === 'active' ? 'Actif' : 'Non disponible';
    const [label, detail] = statusLabels[business?.status || 'missing'] || ['Statut non disponible', 'Le statut de votre dossier ne peut pas être vérifié.'];
    find('[data-club-setting-business-state]').textContent = label;
    find('[data-club-setting-status-detail]').textContent = detail;
    if (active > 0 && !panel.hidden) void loadTasks();
  }
  window.OVRClubSettings = Object.freeze({ hydrate, feedback,
    opened: () => { if (active > 0) void loadTasks(); },
    saved: (form, data) => display(form, { ...baseline.get(form), ...data }, true),
  });
})();
