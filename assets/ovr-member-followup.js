(() => {
  'use strict';
  const fields = 'id,scope,target_user_id,business_id,title,message,require_document,require_confirmation,status,created_at,purpose';
  const bucket = 'ovr-followup-documents';
  const allowed = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  let active;
  const isLicense = row => row?.purpose === 'driver_license_onboarding';

  function start({ client, userId, scope, onLogout }) {
    if (!client || !uuid.test(userId || '') || !['personal', 'professional', 'driver'].includes(scope)) return;
    if (active?.client === client && active.userId === userId && active.scope === scope) return;
    active?.stop();
    const dialog = document.createElement('dialog');
    const compact = scope === 'driver';
    dialog.className = 'ovr-member-followup' + (compact ? ' ovr-followup-compact' : '');
    dialog.setAttribute('aria-labelledby', 'ovr-followup-title');
    dialog.setAttribute('aria-describedby', 'ovr-followup-description');
    dialog.setAttribute('aria-modal', 'true');
    dialog.innerHTML = `<div class="ovr-followup-pane">
      <div class="ovr-followup-banner"><strong>ON VOUS RAMÈNE</strong><button type="button" class="ovr-followup-close" data-followup-close aria-label="Fermer la demande"><span aria-hidden="true">×</span></button></div>
      <section class="ovr-followup-content">
        <p class="ovr-followup-eyebrow">DEMANDE D’INFORMATIONS SUPPLÉMENTAIRES</p>
        <h1 tabindex="-1" id="ovr-followup-title"></h1>
        <h2 class="ovr-followup-request-title" data-followup-request-title hidden></h2>
        <p id="ovr-followup-description"></p>
        <p class="ovr-followup-explanation">Vous pouvez répondre maintenant ou retrouver cette demande dans votre espace.</p>
        <p data-followup-count></p>
        <p class="ovr-followup-receipt" data-followup-receipt role="status" hidden></p>
        <form id="ovr-followup-reply" data-followup-form>
          <fieldset data-followup-uploads hidden><legend>Ajouter un document</legend>
            <p>Choisissez une seule pièce. Formats envoyés : PDF, JPG, PNG ou WebP (10 Mo max.).</p>
            <div class="ovr-followup-file-options">
              <label><span>Choisir une photo dans la galerie</span><input type="file" data-followup-gallery accept="image/*"></label>
              <label><span>Prendre une photo</span><input type="file" data-followup-camera accept="image/*" capture="environment"></label>
              <label><span>Joindre un document</span><input type="file" data-followup-file accept="application/pdf,image/jpeg,image/png,image/webp"></label>
            </div>
            <p role="status" data-followup-file-status></p>
            <div class="ovr-followup-preview" data-followup-preview hidden>
              <img alt="Aperçu de la photo que vous allez envoyer" data-followup-preview-image>
              <label class="ovr-followup-confirm"><input type="checkbox" data-followup-photo-confirm> <span>Je confirme que cette photo est correcte et lisible.</span></label>
            </div>
            <button type="button" class="ovr-followup-logout" data-followup-replace hidden>Choisir un autre document</button>
          </fieldset>
          <label class="ovr-followup-confirm" data-followup-confirm-wrap hidden><input type="checkbox" data-followup-confirm> <span>Je confirme les informations indiquées ci-dessus.</span></label>

          <p data-followup-status role="status" aria-live="polite"></p>
        </form>
      </section>
      <footer class="ovr-followup-actions">
        <button type="button" class="ovr-followup-send" data-followup-receipt-close hidden>Fermer</button>
        <button type="button" class="ovr-followup-send" data-followup-next hidden>Suivant</button>
        <button type="button" class="ovr-followup-logout" data-followup-back hidden>Retour</button>
        <button type="submit" form="ovr-followup-reply" class="ovr-followup-send">Envoyer ma réponse</button>
        <button type="button" class="ovr-followup-logout" data-followup-later>Plus tard</button>
        <button type="button" class="ovr-followup-logout" data-followup-logout>Me déconnecter</button>
      </footer>
    </div>`;
    const get = (selector) => dialog.querySelector(selector);
    const title = get('#ovr-followup-title'), description = get('#ovr-followup-description');
    const count = get('[data-followup-count]'), status = get('[data-followup-status]');
    const fileStatus = get('[data-followup-file-status]'), form = get('[data-followup-form]');
    const file = get('[data-followup-file]'), camera = get('[data-followup-camera]'), gallery = get('[data-followup-gallery]');
    const uploads = get('[data-followup-uploads]'), confirm = get('[data-followup-confirm]');
    const replace = get('[data-followup-replace]');
    const preview = get('[data-followup-preview]'), previewImage = get('[data-followup-preview-image]');
    const photoConfirm = get('[data-followup-photo-confirm]');
    const receipt = get('[data-followup-receipt]'), receiptClose = get('[data-followup-receipt-close]');
    const confirmWrap = get('[data-followup-confirm-wrap]'), submit = get('[type=submit]');
    const logout = get('[data-followup-logout]');
    const heading = get('[data-followup-request-title]'), forward = get('[data-followup-next]'), back = get('[data-followup-back]');
    let step = 1;
    const later = get('[data-followup-later]'), dismiss = get('[data-followup-close]');
    const panelSelector = {
      personal: '[data-myovr-panel="overview"]', professional: '[data-club-panel="overview"]',
      driver: '[data-driver-panel="home"]'
    }[scope];
    const launcher = document.createElement('section');
    launcher.className = 'ovr-followup-launcher';
    launcher.hidden = true;
    launcher.setAttribute('aria-label', 'Demandes OVR en attente');
    const label = document.createElement('strong'), links = document.createElement('div');
    label.textContent = 'Demandes OVR en attente';
    links.className = 'ovr-followup-links';
    launcher.append(label, links);
    let selectedRequestId = null, launcherSignature = '';
    const requestButtons = new Map();
    let rows = [], current = null, selected = null, drafted = null, pending = false, signingOut = false;
    let previousFocus = null, working = true, refreshSerial = 0, selectionSerial = 0, preparing = false, fallbackInert = [], channel, authSubscription;
    let storage;
    try { storage = window.sessionStorage; } catch {}
    const postponementKey = 'ovr-followup-later:' + scope + ':' + userId;
    const postponed = new Set();
    try {
      const saved = JSON.parse(storage?.getItem(postponementKey) || '[]');
      if (Array.isArray(saved)) saved.filter(id => uuid.test(id)).slice(-100).forEach(id => postponed.add(id));
    } catch {}
    const rememberPostponements = () => {
      try { storage?.setItem(postponementKey, JSON.stringify(Array.from(postponed).slice(-100))); } catch {}
    };
    const storageKey = (id) => 'ovr-followup-upload:' + scope + ':' + userId + ':' + id;
    function savedUpload(id) {
      try {
        const value = JSON.parse(storage?.getItem(storageKey(id)) || 'null');
        const prefix = userId + '/' + id + '/';
        const base = value?.path?.startsWith(prefix) && value.path.slice(prefix.length).split('.');
        return base?.length === 2 && uuid.test(base[0]) && Object.values(allowed).includes(base[1]) &&
          typeof value.name === 'string' && value.name.length <= 180 ? value : null;
      } catch { return null; }
    }
    const forget = (id) => { try { storage?.removeItem(storageKey(id)); } catch {} };
    let previewUrl = null, showingReceipt = false;
    const reviewPhoto = () => compact && !isLicense(current) && current?.require_document;
    function clearPreview() {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = null;
      if (!preview.hidden) previewImage.removeAttribute('src');
      preview.hidden = true;
      photoConfirm.checked = false;
    }
    function controls() {
      file.disabled = camera.disabled = gallery.disabled = pending || Boolean(drafted);
      replace.hidden = !drafted && !previewUrl;
      replace.disabled = pending;
      confirm.disabled = photoConfirm.disabled = pending;
      submit.disabled = pending || preparing || Boolean(previewUrl && !photoConfirm.checked);
      submit.textContent = pending ? 'Enregistrement…' : preparing ? 'Préparation de la photo…' : 'Envoyer ma réponse';
      later.disabled = dismiss.disabled = pending || signingOut;
      logout.disabled = pending || signingOut;
      forward.disabled = back.disabled = pending || signingOut;
    }

    photoConfirm.addEventListener('change', controls);
    function showReceipt(request) {
      showingReceipt = true;
      title.textContent = request.require_document ? 'Document reçu' : 'Informations reçues';
      receipt.textContent = request.require_document
        ? 'Merci pour votre document. L’équipe OVR va l’examiner et vous tiendra informé de la suite.'
        : 'Merci pour votre réponse. L’équipe OVR va examiner les informations transmises et vous tiendra informé de la suite.';
      receipt.hidden = receiptClose.hidden = false;
      heading.hidden = description.hidden = count.hidden = form.hidden = submit.hidden = forward.hidden = back.hidden = true;
      focusStep();
    }
    function finishReceipt() {
      showingReceipt = false;
      receipt.hidden = receiptClose.hidden = true;
      close();
      render();
    }
    receiptClose.addEventListener('click', finishReceipt);
    function focusStep() {
      get('.ovr-followup-content').scrollTop = 0;
      title.focus({ preventScroll: true });
    }
    function showStep() {
      const wizard = compact && !isLicense(current);
      const stepTitle = step === 1 ? 'Une demande d’informations a été exigée de la part d’OVR.' :
        step === 2 ? 'Merci de bien vouloir nous communiquer' : 'Votre réponse';
      title.textContent = wizard ? stepTitle : current.title || 'Réponse demandée par OVR';
      heading.hidden = !wizard || step !== 2;
      heading.textContent = wizard && step === 2 ? (current.title || 'Informations demandées') : '';
      description.hidden = wizard && step !== 2;
      description.textContent = !description.hidden ? (current.message || 'Consultez les éléments à compléter ci-dessous.') : '';
      get('.ovr-followup-eyebrow').hidden = wizard;
      get('.ovr-followup-explanation').hidden = wizard;
      count.hidden = wizard;
      const onForm = !wizard || step === 3;
      form.hidden = !onForm;
      submit.hidden = !onForm;
      forward.hidden = onForm;
      back.hidden = !wizard || step === 1;
      logout.hidden = compact;
      later.hidden = compact;
    }
    function goStep(delta) {
      if (!compact || !current || isLicense(current) || !dialog.open || pending || signingOut) return;
      const nextStep = step + delta;
      if (nextStep < 1 || nextStep > 3) return;
      step = nextStep;
      showStep();
      focusStep();
    }
    forward.addEventListener('click', () => goStep(1));
    back.addEventListener('click', () => goStep(-1));

    function open() {
      if (dialog.open) return;
      previousFocus = document.activeElement;
      if (!dialog.isConnected) document.body.append(dialog);
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else {
        fallbackInert = Array.from(document.body.children).filter(node => node !== dialog && !node.inert);
        fallbackInert.forEach(node => { node.inert = true; });
        dialog.setAttribute('open', '');
      }
      focusStep();
    }
    function close() {
      if (!dialog.open) return;
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      fallbackInert.forEach(node => { node.inert = false; });
      fallbackInert = [];
      const button = requestButtons.get(current?.id) || links.firstElementChild;
      const restore = button || previousFocus;
      if (restore?.isConnected) restore.focus?.({ preventScroll: true });
    }
    function postpone() {
      if (pending || signingOut || !dialog.open) return;
      if (showingReceipt) { finishReceipt(); return; }
      rows.forEach(row => postponed.add(row.id));
      rememberPostponements();
      close();
    }
    later.addEventListener('click', postpone);
    dismiss.addEventListener('click', postpone);
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); postpone(); });

    function renderLauncher() {
      launcher.hidden = !rows.length;
      if (rows.length && !launcher.isConnected) {
        const panel = document.querySelector(panelSelector);
        if (panel) panel.before(launcher); // Outside panel visibility so accessible from every tab.
        else document.body.append(launcher);
      }
      const signature = JSON.stringify(rows.map(row => [row.id, row.title]));
      if (signature === launcherSignature) return;
      launcherSignature = signature;
      requestButtons.clear();
      links.replaceChildren();
      for (const row of rows) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = row.title || 'Réponse demandée par OVR';
        button.setAttribute('aria-haspopup', 'dialog');
        button.addEventListener('click', () => {
          if (!working || pending || !rows.some(item => item.id === row.id)) return;
          selectedRequestId = row.id;
          render(true);
        });
        requestButtons.set(row.id, button);
        links.append(button);
      }
    }

    function render(explicit = false) {
      if (current && !rows.some(row => row.id === current.id)) forget(current.id);
      renderLauncher();
      if (showingReceipt) return;
      const preferred = rows.find(row => row.id === selectedRequestId);
      const unpostponed = rows.find(row => !postponed.has(row.id));
      const next = (explicit || dialog.open ? preferred : null) || unpostponed || preferred || rows[0];
      if (!next) {
        clearPreview();
        current = selected = drafted = null;
        close();
        return;
      }
      const changed = current?.id !== next.id;
      if (changed) {
        step = 1;
        form.reset();
        clearPreview();
        selectionSerial++; preparing = false; selected = null;
        drafted = isLicense(next) ? null : savedUpload(next.id);
        // An old image draft cannot be previewed after reload: select the photo again.
        if (compact && drafted && !drafted.path.endsWith('.pdf')) {
          forget(next.id);
          drafted = null;
        }
        status.textContent = '';
        fileStatus.textContent = drafted ? 'Document déjà téléversé : vous pouvez renvoyer votre réponse.' : '';
      }
      current = next;
      selectedRequestId = next.id;
      get('.ovr-followup-eyebrow').textContent = isLicense(next) ? 'DERNIÈRE ÉTAPE DE L’INSCRIPTION' : 'DEMANDE D’INFORMATIONS SUPPLÉMENTAIRES';
      get('.ovr-followup-explanation').textContent = isLicense(next) ? 'Vous pouvez choisir une option ci-dessous ou revenir plus tard.' : 'Vous pouvez répondre maintenant ou retrouver cette demande dans votre espace.';
      showStep();
      if (changed && dialog.open) focusStep();
      count.textContent = rows.length > 1 ? 'Demandes en attente : ' + rows.length : '';
      uploads.hidden = !next.require_document;
      confirmWrap.hidden = !next.require_confirmation;
      controls();
      if (explicit || !postponed.has(next.id)) open();
    }

    async function refresh() {
      if (!working) return;
      const serial = ++refreshSerial;
      try {
        const { data, error } = await client.from('ovr_followup_requests').select(fields)
          .eq('scope', scope).eq('target_user_id', userId).eq('status', 'requested')
          .order('created_at', { ascending: true }).limit(50);
        if (!working || serial !== refreshSerial || error || !Array.isArray(data)) return;
        rows = data.filter(row => uuid.test(row?.id || '') && row.target_user_id === userId &&
          row.scope === scope && row.status === 'requested');
        // Do not replace a form while its upload/RPC is in progress.
        if (!pending) render();
      } catch { /* Keep the last verified state; retry on focus, realtime or polling. */ }
    }

    async function convertPhoto(original) {
      if (original.size > 30 * 1024 * 1024) throw new Error('Photo too large');
      const url = URL.createObjectURL(original);
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        if (!image.naturalWidth || !image.naturalHeight) throw new Error('Invalid photo');
        const canvas = document.createElement('canvas');
        const ratio = Math.min(1, 2600 / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
        const ctx = canvas.getContext('2d', {alpha: false});
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .87));
        if (!blob?.size || blob.size > 10 * 1024 * 1024 || blob.type !== 'image/jpeg') throw new Error('Invalid photo conversion');
        return new File([blob], (original.name.replace(/\.[^.]*$/, '') || 'photo') + '.jpg', { type: 'image/jpeg' });
      } finally { URL.revokeObjectURL(url); }
    }

    function choose(input, photoOnly = false) {
      input.addEventListener('change', async () => {
        if (pending || drafted) return;
        const next = input.files?.[0];
        if (!next) return;
        const serial = ++selectionSerial;
        const requestId = current?.id;
        [file, camera, gallery].filter(other => other !== input).forEach(other => { other.value = ''; });
        clearPreview();
        selected = null; preparing = false; status.textContent = '';
        const validSelection = () => working && serial === selectionSerial && current?.id === requestId;
        try {
          const direct = allowed[next.type] && (next.type !== 'application/pdf' || !photoOnly) && next.size > 0 && next.size <= 10 * 1024 * 1024;
          if (direct) { selected = next; }
          else {
            if (!photoOnly || !next.size || (!next.type.startsWith('image/') && !/\.hei[cf]$/i.test(next.name))) throw new Error('Unsupported');
            preparing = true; controls();
            fileStatus.textContent = 'Préparation de la photo…';
            const photo = await convertPhoto(next);
            if (!validSelection()) return;
            selected = photo;
          }
          if (reviewPhoto() && selected.type.startsWith('image/')) {
            preparing = true;
            controls();
            fileStatus.textContent = 'Préparation de l’aperçu…';
            const objectUrl = URL.createObjectURL(selected);
            try {
              const probe = new Image();
              probe.src = objectUrl;
              await probe.decode();
              if (!validSelection()) return;
              previewImage.src = objectUrl;
              previewUrl = objectUrl;
              preview.hidden = false;
            } finally {
              if (previewUrl !== objectUrl) URL.revokeObjectURL(objectUrl);
            }
          }
          fileStatus.textContent = 'Pièce sélectionnée : ' + selected.name;
        } catch {
          if (!validSelection()) return;
          input.value = ''; selected = null;
          fileStatus.textContent = photoOnly ? 'Cette photo ne peut pas être lue ici. Essayez en JPG, PNG ou WebP.' : 'Choisissez un PDF, JPG, PNG ou WebP de 10 Mo maximum.';
        } finally {
          if (validSelection()) { preparing = false; controls(); }
        }
      });
    }
    choose(file);
    choose(camera, true);
    choose(gallery, true);
    replace.addEventListener('click', () => {
      if (!working || !current || pending || (!drafted && !previewUrl)) return;
      forget(current.id);
      clearPreview();
      drafted = selected = null;
      file.value = camera.value = gallery.value = '';
      fileStatus.textContent = 'Choisissez le nouveau document.';
      status.textContent = '';
      controls();
      file.focus();
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const request = current;
      if (!working || !request || pending || preparing || (compact && !isLicense(request) && step !== 3)) return;
      if (request.require_document && !selected && !drafted) {
        status.textContent = 'Ajoutez le document demandé avant d’envoyer.';
        file.focus();
        return;
      }
      if (reviewPhoto() && selected?.type.startsWith('image/') && (!previewUrl || !photoConfirm.checked)) {
        status.textContent = 'Confirmez l’aperçu de votre photo avant l’envoi.';
        photoConfirm.focus();
        return;
      }
      if (request.require_confirmation && !confirm.checked) {
        status.textContent = 'Cochez la confirmation avant d’envoyer votre réponse.';
        confirm.focus();
        return;
      }
      const confirmed = request.require_confirmation ? confirm.checked : false;
      pending = true;
      controls();
      status.textContent = 'Enregistrement de votre réponse…';
      try {
        if (request.require_document && !drafted) {
          const chosen = selected;
          const path = userId + '/' + request.id + '/' + crypto.randomUUID() + '.' + allowed[chosen.type];
          const name = isLicense(request) ? 'permis-de-conduire.' + allowed[chosen.type] : chosen.name.replace(/[\\/\u0000-\u001f\u007f]/g, '_').trim().slice(0, 180) || 'document.' + allowed[chosen.type];
          const result = await client.storage.from(bucket).upload(path, chosen, { upsert: false, contentType: chosen.type });
          if (result.error) throw new Error('upload');
          if (!working) return;
          drafted = { path, name };
          if (!isLicense(request)) { try { storage?.setItem(storageKey(request.id), JSON.stringify(drafted)); } catch {} }
          fileStatus.textContent = 'Document téléversé. Enregistrement de votre réponse…';
        }
        const result = await client.rpc('ovr_followup_submit', {
          p_request_id: request.id,
          p_confirmed: confirmed,
          p_storage_path: request.require_document ? drafted.path : null,
          p_original_name: request.require_document ? drafted.name : null
        });
        if (!working) return;
        const row = Array.isArray(result.data) ? result.data[0] : result.data;
        if (result.error || row?.id !== request.id || row.status !== 'submitted') throw new Error('submit');
        forget(request.id);
        if (isLicense(request)) window.dispatchEvent(new Event("ovr:driver-license-submitted"));
        postponed.delete(request.id);
        rememberPostponements();
        ++refreshSerial;
        rows = rows.filter(item => item.id !== request.id);
        pending = false;
        if (compact && !isLicense(request)) {
          clearPreview();
          showReceipt(request);
        }
        render();
        void refresh();
      } catch {
        if (working) {
          status.textContent = drafted
            ? 'Votre document a été téléversé, mais la réponse n’a pas été confirmée. Réessayez sans ajouter le fichier.'
            : 'Votre réponse n’a pas été enregistrée. Vérifiez le document ou votre connexion et réessayez.';
          void refresh();
        }
      } finally {
        pending = false;
        if (working) controls();
      }
    });

    logout.addEventListener('click', async () => {
      if (!working || signingOut) return;
      const logoutScope={personal:"myovr",professional:"club",driver:"driver"}[scope];
      if(!await (window.OVRConfirmLogout?.ask({scope:logoutScope,trigger:logout}) ?? window.confirm("Confirmer la déconnexion ?")))return;
      if(!working||signingOut)return;
      signingOut = true;
      controls();
      try {
        const result = await client.auth.signOut({ scope: 'local' });
        if (result?.error) throw result.error;
        stop();
        if (typeof onLogout === 'function') onLogout();
        else location.reload();
      } catch {
        if (working) status.textContent = 'La déconnexion n’a pas abouti. Réessayez.';
      } finally { signingOut = false; if (working) controls(); }
    });

    const focused = () => { if (document.visibilityState !== 'hidden') void refresh(); };
    const timer = window.setInterval(focused, 15000);
    window.addEventListener('focus', focused);
    document.addEventListener('visibilitychange', focused);
    authSubscription = client.auth.onAuthStateChange?.((event) => {
      if (event === 'SIGNED_OUT') stop();
    })?.data?.subscription;
    try {
      channel = client.channel?.('ovr-followup-' + scope + '-' + userId)
        ?.on('postgres_changes', { event: '*', schema: 'public', table: 'ovr_followup_requests', filter: 'target_user_id=eq.' + userId }, focused)
        ?.subscribe();
    } catch {}
    function stop() {
      if (!working) return;
      working = false;
      clearPreview();
      window.clearInterval(timer);
      window.removeEventListener('focus', focused);
      document.removeEventListener('visibilitychange', focused);
      authSubscription?.unsubscribe();
      try {
        const prefix = 'ovr-followup-upload:' + scope + ':' + userId + ':';
        for (let index = (storage?.length || 0) - 1; index >= 0; index--) {
          const key = storage.key(index);
          if (key === postponementKey || key?.startsWith(prefix)) storage.removeItem(key);
        }
      } catch {}
      if (channel) void client.removeChannel(channel);
      close();
      dialog.remove();
      launcher.remove();
      if (active?.stop === stop) active = null;
    }
    async function openRequest(requestId) {
      if (!uuid.test(requestId || "") || !working || pending || signingOut || showingReceipt) return false;
      await refresh();
      if (!working || pending || signingOut || !rows.some(item => item.id===requestId)) return false;
      selectedRequestId=requestId;
      render(true);
      return dialog.open===true;
    }
    active = { client, userId, scope, stop, openRequest };
    void refresh();
  }
  window.OVRMemberFollowup = Object.freeze({ start, openRequest: id => active?.openRequest(id) });
})();
