(function () {
  const questionnaireVersion = "2026-12-v1";
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const questions = [
    { key: "sector", title: "Quel est votre secteur d’activité ?", options: ["Hôtellerie et restauration", "Bars et établissements de nuit", "Événementiel", "Entreprise privée", "Comité social et économique (CSE)", "Association", "Collectivité ou organisme public", "Autre (à préciser)"], other: true },
    { key: "workforce", title: "Combien de collaborateurs compte votre entreprise ?", options: ["1 à 9", "10 à 49", "50 à 99", "100 à 249", "250 à 499", "500 à 999", "1 000 et plus"] },
    { key: "monthly_events", title: "Combien d’événements organisez-vous en moyenne par mois ?", options: ["Aucun actuellement", "Moins d’un événement par mois", "1 à 2", "3 à 5", "6 à 10", "Plus de 10"] },
    { key: "event_types", title: "Quels types d’événements organisez-vous ?", multiple: true, options: ["Séminaires d’entreprise", "Soirées d’entreprise", "Cocktails et réceptions", "Mariages", "Événements privés", "Événements publics", "Congrès et salons professionnels", "Activités de team building", "Autre", "Aucun actuellement"] },
    { key: "services", title: "Pour quelles prestations souhaitez-vous être accompagné par OVR ?", multiple: true, options: ["Raccompagnement de vos clients avec leur propre véhicule", "Raccompagnement de vos collaborateurs avec leur propre véhicule", "Déplacement de véhicules sans passager", "Navettes d’entreprise", "Transport de personnes en van", "Mise à disposition de voituriers lors d’événements", "Vestiaire de clés sécurisé", "Autre besoin", "Je souhaite découvrir vos prestations"], other: true },
    { key: "event_attendance", title: "Combien de personnes participent généralement à vos événements ?", options: ["Moins de 20 personnes", "20 à 50 personnes", "51 à 100 personnes", "101 à 250 personnes", "251 à 500 personnes", "Plus de 500 personnes", "Non concerné"] },
    { key: "service_areas", title: "Dans quelle zone géographique souhaitez-vous bénéficier de nos prestations ?", type: "text", placeholder: "Villes, départements ou zones, séparés par des virgules" },
    { key: "usage_frequency", title: "À quelle fréquence envisagez-vous d’utiliser nos services ?", options: ["Occasionnellement", "Plusieurs fois par mois", "Chaque semaine", "Quotidiennement", "Lors d’événements spécifiques", "Je ne sais pas encore"] },
    { key: "current_provider", title: "Disposez-vous actuellement d’un prestataire de transport ou de voiturier ?", options: ["Oui", "Non", "Nous recherchons actuellement un prestataire"] },
    { key: "use_cases", title: "Dans quel cadre souhaitez-vous utiliser OVR ?", multiple: true, options: ["Sécurité routière", "Prévention des risques liés à l’alcool", "Responsabilité sociétale des entreprises (RSE)", "Mobilité des collaborateurs", "Amélioration de l’expérience client", "Organisation événementielle", "Avantages proposés aux salariés", "Autre"] },
    { key: "monthly_budget", title: "Quel budget envisagez-vous de consacrer à ces prestations chaque mois ?", options: ["Moins de 250 €", "Entre 250 € et 500 €", "Entre 500 € et 1 000 €", "Entre 1 000 € et 2 500 €", "Entre 2 500 € et 5 000 €", "Plus de 5 000 €", "Budget non défini", "Je préfère ne pas répondre"] },
    { key: "start_timing", title: "Quand souhaitez-vous commencer à utiliser nos services ?", options: ["Dès maintenant", "Dans les 30 prochains jours", "Dans les trois prochains mois", "Dans les six prochains mois", "Aucun projet immédiat"] },
    { key: "advisor_contact", title: "Souhaitez-vous être accompagné par un conseiller OVR Club ?", options: ["Oui, par téléphone", "Oui, par e-mail", "Oui, lors d’un rendez-vous", "Non, pas pour le moment"] },
    { key: "special_needs", title: "Avez-vous des besoins particuliers à nous communiquer ?", type: "textarea", optional: true, placeholder: "Votre réponse est facultative." },
  ];
  let state = null;

  function root() {
    let node = document.getElementById("ovrclub-onboarding");
    if (!node) {
      node = document.createElement("section");
      node.id = "ovrclub-onboarding";
      node.className = "ovrclub-onboarding";
      node.hidden = true;
      node.setAttribute("aria-live", "polite");
      document.querySelector(".professional-portal-root")?.insertBefore(node, document.getElementById("professional-workspace"));
    }
    return node;
  }
  function userLabel(profile) { return [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") || "À renseigner"; }
  function accountSummary(profile, business, email) {
    return `<dl class="ovrclub-onboarding-summary"><div><dt>Raison sociale</dt><dd>${escapeHtml(business?.legal_name || business?.name || "À renseigner")}</dd></div><div><dt>SIRET</dt><dd>${escapeHtml(business?.siret || "À renseigner")}</dd></div><div><dt>Représentant</dt><dd>${escapeHtml(userLabel(profile))}</dd></div><div><dt>E-mail professionnel</dt><dd>${escapeHtml(email || profile?.email || "À renseigner")}</dd></div><div><dt>Téléphone</dt><dd>${escapeHtml(profile?.phone || business?.phone || "Non renseigné")}</dd></div></dl>`;
  }
  function progressMarkup(step) {
    const completed = Math.min(100, Math.round((step / 16) * 100));
    return `<div class="ovrclub-onboarding-progress"><div><span>Votre parcours professionnel</span><strong>${completed}%</strong></div><progress max="16" value="${Math.min(step, 16)}">${completed}%</progress></div>`;
  }
  function setError(text) {
    const box = root().querySelector("[data-onboarding-error]");
    if (!box) return;
    box.textContent = text || "";
    box.hidden = !text;
    if (text) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  async function save(step = state.step, finish = false) {
    const { error } = await state.client.rpc("save_ovr_professional_onboarding", {
      requested_step: step,
      requested_answers: state.answers,
      business_details_confirmed: state.companyReviewed,
      finish_onboarding: finish,
    });
    if (error) {
      console.error("[OVR Club] Onboarding save failed", error);
      throw new Error("Vos réponses n’ont pas pu être enregistrées. Vérifiez votre connexion puis réessayez.");
    }
    state.step = step;
  }
  async function ensureQuestionnaireRecord() {
    const { error } = await state.client.rpc("ensure_ovr_professional_onboarding");
    if (error) {
      console.error("[OVR Club] Could not initialize onboarding for this professional", error);
      throw new Error("Le parcours de bienvenue n’a pas pu être préparé. Réessayez dans quelques instants.");
    }
  }
  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => save().catch((error) => setError(error.message)), 350);
  }
  function setAnswer(key, value) {
    state.answers[key] = value;
    scheduleSave();
  }
  function selected(key, value) {
    const current = state.answers[key];
    return Array.isArray(current) ? current.includes(value) : current === value;
  }
  function toggleAnswer(definition, value) {
    const current = Array.isArray(state.answers[definition.key]) ? [...state.answers[definition.key]] : [];
    const index = current.indexOf(value);
    if (definition.key === "event_types" && value === "Aucun actuellement") state.answers[definition.key] = index >= 0 ? [] : [value];
    else {
      if (index >= 0) current.splice(index, 1); else current.push(value);
      state.answers[definition.key] = definition.key === "event_types" ? current.filter((entry) => entry !== "Aucun actuellement") : current;
    }
    render();
    scheduleSave();
  }
  function renderQuestion(definition, index) {
    const value = state.answers[definition.key];
    let control = "";
    if (definition.type === "text" || definition.type === "textarea") {
      const tag = definition.type === "textarea" ? "textarea" : "input";
      const attrs = definition.type === "textarea" ? "rows=4" : 'type="text"';
      control = `<label class="ovrclub-onboarding-free-answer">${definition.type === "textarea" ? "Votre réponse" : "Zone(s) souhaitée(s)"}<${tag} data-answer="${definition.key}" ${attrs} placeholder="${escapeHtml(definition.placeholder)}">${definition.type === "textarea" ? escapeHtml(value || "") : ""}</${tag}></label>`;
    } else {
      control = `<div class="ovrclub-answer-list ${definition.multiple ? "is-multiple" : ""}" role="${definition.multiple ? "group" : "radiogroup"}" aria-label="${escapeHtml(definition.title)}">${definition.options.map((option, optionIndex) => `<button class="ovrclub-answer ${selected(definition.key, option) ? "is-selected" : ""}" type="button" data-answer-option="${escapeHtml(option)}" aria-pressed="${selected(definition.key, option)}" data-answer-key="${definition.key}" data-answer-multiple="${definition.multiple ? "1" : "0"}"><span class="ovrclub-answer-mark" aria-hidden="true">${selected(definition.key, option) ? "✓" : definition.multiple ? "" : optionIndex + 1}</span>${escapeHtml(option)}</button>`).join("")}</div>`;
      if (definition.other && (value === "Autre (à préciser)" || (Array.isArray(value) && value.includes("Autre besoin")))) {
        control += `<label class="ovrclub-onboarding-free-answer">Précisez votre besoin<input type="text" data-answer="${definition.key}_details" value="${escapeHtml(state.answers[definition.key + "_details"] || "")}" maxlength="500"></label>`;
      }
    }
    const help = index === 4 ? "Vous pouvez sélectionner plusieurs réponses." : index === 3 ? "Vous pouvez sélectionner plusieurs réponses." : index === 9 ? "Plusieurs réponses possibles." : "";
    const title = definition.key === "event_attendance" && state.answers.monthly_events === "Aucun actuellement"
      ? "Même si vous n’organisez pas d’événement actuellement, combien de personnes participeraient généralement à vos événements ?"
      : definition.title;
    const adaptiveHelp = definition.key === "services" && state.answers.sector === "Hôtellerie et restauration"
      ? "Vous pouvez indiquer les besoins liés à votre clientèle, à votre équipe ou à vos événements."
      : help;
    return `${progressMarkup(state.step)}<p class="ovrclub-onboarding-eyebrow">QUESTION ${index + 1} SUR 14</p><h2>${escapeHtml(title)}</h2>${adaptiveHelp ? `<p class="ovrclub-onboarding-help">${adaptiveHelp}</p>` : ""}${control}`;
  }
  function render() {
    const panel = root();
    panel.hidden = false;
    document.getElementById("professional-workspace").hidden = true;
    const step = state.step;
    let content = "";
    let primaryLabel = "Suivant";
    if (step === 0) {
      content = `<img class="ovrclub-onboarding-logo" src="assets/ovrclub_logo_entreprise-dark.png" alt="OVR Club"><p class="ovrclub-onboarding-eyebrow">VOTRE ESPACE PROFESSIONNEL</p><h1>Bienvenue sur votre espace OVR Club !</h1><p class="ovrclub-onboarding-lead">Votre espace professionnel vous permet de gérer vos prestations de voiturier et de transport afin d’offrir à vos clients et collaborateurs des solutions de retour en toute sécurité, notamment avec leur propre véhicule.</p><p class="ovrclub-onboarding-lead">Afin de mieux connaître votre entreprise et de vous proposer un accompagnement adapté à vos besoins, nous vous invitons à répondre à quelques questions.</p>`;
      primaryLabel = "Commençons";
    } else if (step === 1) {
      content = `${progressMarkup(step)}<p class="ovrclub-onboarding-eyebrow">VÉRIFICATION DES INFORMATIONS</p><h1>Confirmez les informations de votre entreprise</h1><p class="ovrclub-onboarding-lead">Ces informations proviennent de votre inscription. Une demande de correction sera examinée par OVR et ne validera pas automatiquement votre entreprise.</p>${accountSummary(state.profile, state.business, state.user.email)}<div class="ovrclub-onboarding-correction"><label><input type="checkbox" data-company-reviewed ${state.companyReviewed ? "checked" : ""}> J’ai vérifié ces informations.</label><label>Correction à demander (facultatif)<textarea data-company-correction rows="3" maxlength="1200" placeholder="Indiquez les informations à corriger. Elles seront examinées par OVR.">${escapeHtml(state.answers.company_correction_request || "")}</textarea></label></div>`;
    } else if (step >= 2 && step <= 15) {
      content = renderQuestion(questions[step - 2], step - 2);
    } else if (step === 16) {
      content = `${progressMarkup(step)}<p class="ovrclub-onboarding-eyebrow">DERNIÈRE ÉTAPE</p><h1>Renforcez la sécurité de votre compte professionnel</h1><p class="ovrclub-onboarding-lead">Votre espace OVR Club contient des informations relatives à votre entreprise. Nous vous recommandons d’activer la double authentification afin de renforcer la protection de votre compte contre les accès non autorisés.</p><div class="ovrclub-mfa-choice"><button class="button button-gold" type="button" data-enable-mfa>Activer la double authentification</button><button class="button button-secondary" type="button" data-skip-mfa>Continuer sans l’activer</button></div><div data-enrollment></div>`;
      primaryLabel = "";
    } else {
      content = `<img class="ovrclub-onboarding-logo" src="assets/ovrclub_logo_entreprise-dark.png" alt="OVR Club"><div class="ovrclub-onboarding-success" aria-hidden="true">✓</div><h1>Votre espace OVR Club est prêt !</h1><p class="ovrclub-onboarding-lead">Nous vous remercions pour votre confiance. Les informations communiquées nous permettront de mieux comprendre vos besoins et de vous proposer un accompagnement adapté à votre entreprise.</p>${state.business?.status && state.business.status !== "approved" ? `<p class="ovrclub-onboarding-status">Votre entreprise est toujours en attente de validation administrative. Les fonctions concernées resteront restreintes jusqu’à la décision d’OVR.</p>` : ""}`;
      primaryLabel = "";
    }
    panel.innerHTML = `<div class="ovrclub-onboarding-card">${content}<div class="ovrclub-onboarding-actions"><div data-onboarding-error role="alert" hidden></div>${step > 0 && step < 17 ? '<button class="button button-secondary" type="button" data-onboarding-back>Précédent</button>' : ""}${primaryLabel ? `<button class="button button-gold" type="button" data-onboarding-next>${primaryLabel}</button>` : ""}</div></div>`;
    panel.querySelector("[data-company-reviewed]")?.addEventListener("change", (event) => { state.companyReviewed = event.currentTarget.checked; scheduleSave(); });
    panel.querySelector("[data-company-correction]")?.addEventListener("input", (event) => { state.answers.company_correction_request = event.currentTarget.value; scheduleSave(); });
    panel.querySelectorAll("[data-answer-option]").forEach((button) => button.addEventListener("click", () => {
      const definition = questions[Number(state.step) - 2];
      if (button.dataset.answerMultiple === "1") toggleAnswer(definition, button.dataset.answerOption);
      else {
        state.answers[definition.key] = button.dataset.answerOption;
        clearTimeout(state.saveTimer);
        // A free-text clarification must remain visible long enough to be completed.
        if (definition.other && (button.dataset.answerOption === "Autre (à préciser)" || button.dataset.answerOption === "Autre besoin")) {
          render();
          scheduleSave();
          return;
        }
        advance().catch((error) => setError(error.message));
      }
    }));
    panel.querySelectorAll("[data-answer]").forEach((field) => field.addEventListener("input", (event) => { setAnswer(event.currentTarget.dataset.answer, event.currentTarget.value); }));
    panel.querySelector("[data-onboarding-back]")?.addEventListener("click", () => { state.step = Math.max(0, state.step - 1); render(); });
    panel.querySelector("[data-onboarding-next]")?.addEventListener("click", () => advance().catch((error) => setError(error.message)));
    panel.querySelector("[data-skip-mfa]")?.addEventListener("click", () => completeOnboarding().catch((error) => setError(error.message)));
    panel.querySelector("[data-enable-mfa]")?.addEventListener("click", () => beginEnrollment("onboarding").catch((error) => setError(error.message)));
  }
  async function advance() {
    clearTimeout(state.saveTimer);
    const step = state.step;
    if (step === 1 && !state.companyReviewed) { setError("Veuillez confirmer que vous avez vérifié les informations professionnelles."); return; }
    if (step >= 2 && step <= 15) {
      const question = questions[step - 2];
      const answer = state.answers[question.key];
      if (!question.optional && !(Array.isArray(answer) ? answer.length : String(answer || "").trim())) { setError("Veuillez sélectionner ou renseigner une réponse pour continuer."); return; }
      if (question.other && (answer === "Autre (à préciser)" || (Array.isArray(answer) && answer.includes("Autre besoin"))) && !String(state.answers[question.key + "_details"] || "").trim()) { setError("Veuillez préciser votre réponse dans le champ prévu."); return; }
    }
    const next = Math.min(16, step + 1);
    await save(next, false);
    render();
  }
  async function completeOnboarding() {
    clearTimeout(state.saveTimer);
    try { await save(17, true); }
    catch (error) { setError(error.message); return; }
    state.step = 17;
    render();
    const finishAndContinue = async () => {
      root().hidden = true;
      await state.onComplete();
    };
    // Let the confirmation remain readable, then open the professional dashboard.
    window.setTimeout(finishAndContinue, 1800);
  }
  function enrollmentMarkup(data) {
    const host = root().querySelector("[data-enrollment]");
    if (!host) return;
    host.innerHTML = `<div class="ovrclub-mfa-setup"><h2>Configurez votre application d’authentification</h2><ol><li>Ouvrez une application compatible TOTP (par exemple Microsoft Authenticator, Google Authenticator ou 1Password).</li><li>Scannez ce QR code, ou saisissez la clé de configuration manuelle.</li><li>Saisissez le code temporaire à six chiffres affiché par l’application.</li></ol><img class="ovrclub-mfa-qr" src="${escapeHtml(data.totp.qr_code)}" alt="QR code de configuration TOTP"><details><summary>Afficher la configuration manuelle</summary><code>${escapeHtml(data.totp.secret)}</code></details><form data-mfa-verify-form><label>Code temporaire à six chiffres<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" required></label><button class="button button-gold" type="submit">Vérifier et activer</button><div class="ovrclub-form-error" data-mfa-error role="alert" hidden></div></form></div>`;
    host.querySelector("form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const errorNode = form.querySelector("[data-mfa-error]");
      const code = String(new FormData(form).get("code") || "").replace(/\D/g, "");
      if (!/^\d{6}$/.test(code)) { errorNode.textContent = "Saisissez le code temporaire à six chiffres."; errorNode.hidden = false; return; }
      const button = form.querySelector("button[type=submit]"); button.disabled = true; errorNode.hidden = true;
      try {
        const { data: challenge, error: challengeError } = await state.client.auth.mfa.challenge({ factorId: data.id });
        if (challengeError) throw challengeError;
        const { error: verifyError } = await state.client.auth.mfa.verify({ factorId: data.id, challengeId: challenge.id, code });
        if (verifyError) throw verifyError;
        const { error: requiredError } = await state.client.rpc("set_ovr_professional_mfa_required", { enable_mfa: true });
        if (requiredError) throw requiredError;
        if (state.target === "onboarding") await completeOnboarding();
        else await renderSecurity();
      } catch (error) {
        console.error("[OVR Club] TOTP activation failed", error);
        errorNode.textContent = "Le code n’a pas pu être vérifié. Contrôlez l’heure de votre appareil et réessayez.";
        errorNode.hidden = false;
        button.disabled = false;
      }
    });
  }
  async function beginEnrollment(target) {
    state.target = target;
    const { data: factors, error: listError } = await state.client.auth.mfa.listFactors();
    if (listError) throw new Error("La configuration de la double authentification n’a pas pu démarrer. Réessayez.");
    const verified = (factors?.totp || []).find((factor) => factor.status === "verified");
    if (verified) {
      const { error } = await state.client.rpc("set_ovr_professional_mfa_required", { enable_mfa: true });
      if (error) throw new Error("La double authentification est déjà configurée, mais son activation n’a pas pu être confirmée côté serveur.");
      if (target === "onboarding") await completeOnboarding(); else await renderSecurity();
      return;
    }
    const pending = (factors?.totp || []).find((factor) => factor.status !== "verified");
    if (pending) await state.client.auth.mfa.unenroll({ factorId: pending.id }).catch(() => null);
    const { data, error } = await state.client.auth.mfa.enroll({ factorType: "totp", friendlyName: "OVR Club" });
    if (error || !data?.totp?.qr_code || !data?.id) throw new Error("Le QR code de configuration n’a pas pu être créé. Réessayez.");
    enrollmentMarkup(data);
  }
  async function challengeForDashboard(client, user) {
    const { data: setting, error: settingError } = await client.from("professional_security_settings").select("mfa_required").eq("user_id", user.id).maybeSingle();
    if (settingError) {
      if (settingError.code === "42P01" || settingError.code === "PGRST205") return true;
      console.error("[OVR Club] MFA settings lookup failed", settingError);
      showGate("La vérification de sécurité n’a pas pu aboutir. Réessayez dans quelques instants.", true);
      return false;
    }
    if (!setting?.mfa_required) return true;
    const { data: assurance, error: assuranceError } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assuranceError) { showRecoveryGate(); return false; }
    if (assurance.currentLevel === "aal2") return true;
    const { data: factors, error: factorError } = await client.auth.mfa.listFactors();
    const factor = (factors?.totp || []).find((item) => item.status === "verified");
    if (factorError || !factor) { showRecoveryGate(); return false; }
    showChallenge(client, factor, user);
    return false;
  }
  function showRecoveryGate() {
    const gate = document.getElementById("club-gate");
    gate.hidden = false;
    gate.innerHTML = `<img src="assets/ovrclub_logo_entreprise-dark.png" alt="OVR Club"><h1>Vérification de sécurité requise</h1><p>Votre compte requiert la double authentification, mais aucun facteur vérifié n’est disponible sur cette session. Pour protéger votre entreprise, contactez OVR afin de suivre la procédure de récupération de compte.</p><a class="button button-gold" href="mailto:contact@onvousramene.fr?subject=R%C3%A9cup%C3%A9ration%20du%20compte%20OVR%20Club">Contacter OVR pour récupérer mon compte</a>`;
    document.getElementById("professional-workspace").hidden = true;
  }
  function showChallenge(client, factor, user) {
    const gate = document.getElementById("club-gate");
    gate.hidden = false;
    gate.innerHTML = `<img src="assets/ovrclub_logo_entreprise-dark.png" alt="OVR Club"><h1>Vérifiez votre identité</h1><p>Saisissez le code temporaire à six chiffres affiché par votre application d’authentification pour ouvrir OVR Club.</p><form class="ovrclub-mfa-challenge" data-mfa-challenge><label>Code d’authentification<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" required></label><button class="button button-gold" type="submit">Vérifier le code</button><div class="ovrclub-form-error" data-mfa-error role="alert" hidden></div></form>`;
    gate.querySelector("form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector("button"); const errorNode = form.querySelector("[data-mfa-error]");
      const code = String(new FormData(form).get("code") || "").replace(/\D/g, "");
      if (!/^\d{6}$/.test(code)) { errorNode.textContent = "Saisissez le code temporaire à six chiffres."; errorNode.hidden = false; return; }
      button.disabled = true; errorNode.hidden = true;
      try {
        const { data: challenge, error: challengeError } = await client.auth.mfa.challenge({ factorId: factor.id });
        if (challengeError) throw challengeError;
        const { error: verifyError } = await client.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.id, code });
        if (verifyError) throw verifyError;
        const { data: session, error: sessionError } = await client.auth.getSession();
        if (sessionError || !session.session) throw sessionError || new Error("Session indisponible");
        gate.hidden = true;
        await window.OVRClubOnboarding?.continueAfterSecurity(client, user, () => state.onComplete?.());
      } catch (error) {
        console.error("[OVR Club] TOTP challenge failed", error);
        errorNode.textContent = "Ce code est incorrect ou expiré. Vérifiez votre application et réessayez.";
        errorNode.hidden = false;
        button.disabled = false;
      }
    });
  }
  async function renderSecurity() {
    const panel = document.querySelector('[data-club-panel="security"]');
    if (!panel) return;
    const { data: setting, error } = await state.client.from("professional_security_settings").select("mfa_required").eq("user_id", state.user.id).maybeSingle();
    const { data: factors } = await state.client.auth.mfa.listFactors();
    const verified = (factors?.totp || []).find((factor) => factor.status === "verified");
    panel.innerHTML = `<div class="myovr-page-heading"><p class="myovr-eyebrow">PROTECTION DE VOTRE ENTREPRISE</p><h1>Sécurité du compte</h1></div><article class="myovr-card"><h2>Double authentification</h2><p>${error ? "L’état de la double authentification ne peut pas être consulté pour le moment." : setting?.mfa_required && verified ? "Activée — un code de votre application est demandé lors des connexions." : "Non activée — la double authentification est facultative."}</p><div class="ovrclub-security-actions">${setting?.mfa_required && verified ? '<button class="button button-secondary" type="button" data-disable-mfa>Désactiver la double authentification</button>' : '<button class="button button-gold" type="button" data-enable-mfa>Activer la double authentification</button>'}<a href="mailto:contact@onvousramene.fr?subject=R%C3%A9cup%C3%A9ration%20du%20compte%20OVR%20Club">Instructions de récupération du compte</a></div><div data-enrollment></div><div data-security-error class="ovrclub-form-error" role="alert" hidden></div></article><form class="portal-form myovr-card" data-password-change><h2>Modifier le mot de passe</h2><label>Nouveau mot de passe<input name="password" type="password" minlength="12" autocomplete="new-password" required></label><label>Confirmer le mot de passe<input name="confirm" type="password" minlength="12" autocomplete="new-password" required></label><button class="button button-gold" type="submit">Mettre à jour mon mot de passe</button><div data-password-error class="ovrclub-form-error" role="alert" hidden></div></form>`;
    panel.querySelector("[data-enable-mfa]")?.addEventListener("click", () => beginEnrollment("security").catch((err) => showSecurityError(err.message)));
    panel.querySelector("[data-disable-mfa]")?.addEventListener("click", () => beginDisableMfa(verified).catch((err) => showSecurityError(err.message)));
    panel.querySelector("[data-password-change]")?.addEventListener("submit", async (event) => {
      event.preventDefault(); const form = event.currentTarget; const errorNode = form.querySelector("[data-password-error]"); const data = Object.fromEntries(new FormData(form));
      if (data.password !== data.confirm) { errorNode.textContent = "Les mots de passe ne correspondent pas."; errorNode.hidden = false; return; }
      const { error: passwordError } = await state.client.auth.updateUser({ password: data.password });
      if (passwordError) { console.error("[OVR Club] Password update failed", passwordError); errorNode.textContent = "Le mot de passe n’a pas pu être modifié. Vérifiez les critères puis réessayez."; errorNode.hidden = false; return; }
      form.reset(); showMessage("Votre mot de passe a été modifié.");
    });
  }
  function showSecurityError(text) { const node = document.querySelector('[data-club-panel="security"] [data-security-error]'); if (node) { node.textContent = text; node.hidden = false; } }
  async function beginDisableMfa(factor) {
    if (!factor) throw new Error("Aucun facteur d’authentification vérifié n’est disponible.");
    const panel = document.querySelector('[data-club-panel="security"] [data-enrollment]');
    panel.innerHTML = `<form class="ovrclub-mfa-challenge" data-disable-form><p>Pour confirmer la désactivation, saisissez un code temporaire de votre application d’authentification.</p><label>Code à six chiffres<input name="code" inputmode="numeric" autocomplete="one-time-code" minlength="6" maxlength="6" required></label><button class="button button-gold" type="submit">Confirmer la désactivation</button><div class="ovrclub-form-error" data-mfa-error role="alert" hidden></div></form>`;
    panel.querySelector("form")?.addEventListener("submit", async (event) => {
      event.preventDefault(); const form = event.currentTarget; const errorNode = form.querySelector("[data-mfa-error]"); const code = String(new FormData(form).get("code") || "").replace(/\D/g, ""); const button = form.querySelector("button"); button.disabled = true;
      try {
        const { data: challenge, error: challengeError } = await state.client.auth.mfa.challenge({ factorId: factor.id }); if (challengeError) throw challengeError;
        const { error: verifyError } = await state.client.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.id, code }); if (verifyError) throw verifyError;
        const { error: settingError } = await state.client.rpc("set_ovr_professional_mfa_required", { enable_mfa: false }); if (settingError) throw settingError;
        const { error: unenrollError } = await state.client.auth.mfa.unenroll({ factorId: factor.id });
        if (unenrollError) { await state.client.rpc("set_ovr_professional_mfa_required", { enable_mfa: true }); throw unenrollError; }
        await renderSecurity(); showMessage("La double authentification a été désactivée après vérification de votre identité.");
      } catch (error) { console.error("[OVR Club] TOTP disable failed", error); errorNode.textContent = "La désactivation n’a pas abouti. Vérifiez le code et réessayez."; errorNode.hidden = false; button.disabled = false; }
    });
  }
  function showMessage(text) {
    const notice = document.getElementById("club-notice");
    if (notice) { notice.textContent = text; notice.classList.add("is-success"); notice.classList.remove("is-error"); }
  }
  async function start(client, user, onComplete) {
    state = { client, user, onComplete, step: 0, answers: {}, companyReviewed: false, saveTimer: null, target: "onboarding", profile: null, business: null };
    // Create a persistent record for older professional accounts too. The RPC
    // validates the professional role server-side and never resets completed rows.
    await ensureQuestionnaireRecord();
    const [{ data: profile, error: profileError }, { data: business, error: businessError }, { data: record, error: onboardingError }] = await Promise.all([
      client.from("profiles").select("id,email,first_name,last_name,phone").eq("id", user.id).maybeSingle(),
      client.from("businesses").select("id,name,legal_name,siret,phone,address,status").eq("owner_id", user.id).maybeSingle(),
      client.from("professional_onboarding").select("user_id,business_id,questionnaire_version,current_step,answers,company_info_confirmed,status").eq("user_id", user.id).maybeSingle(),
    ]);
    if (onboardingError) {
      if (onboardingError.code === "42P01" || onboardingError.code === "PGRST205") return false;
      console.error("[OVR Club] Onboarding lookup failed", onboardingError);
      throw new Error("Le parcours de bienvenue n’a pas pu être chargé. Réessayez dans quelques instants.");
    }
    if (!record || record.status === "completed") return false;
    if (profileError || businessError) { console.error("[OVR Club] Onboarding profile lookup failed", profileError || businessError); throw new Error("Les informations professionnelles n’ont pas pu être chargées."); }
    state.profile = profile; state.business = business; state.answers = record.answers || {}; state.step = Math.max(0, Math.min(16, Number(record.current_step) || 0)); state.companyReviewed = !!record.company_info_confirmed;
    render();
    return true;
  }
  async function finishAccess(client, user, onComplete) {
    if (!state || state.user.id !== user.id) state = { client, user, onComplete };
    const gate = await challengeForDashboard(client, user);
    if (!gate) return "blocked";
    const isInOnboarding = await start(client, user, onComplete);
    if (isInOnboarding) return "onboarding";
    return "continue";
  }
  async function continueAfterSecurity(client, user, onComplete) {
    const result = await finishAccess(client, user, onComplete);
    if (result === "continue") await onComplete?.();
    return result;
  }
  window.OVRClubOnboarding = { finishAccess, continueAfterSecurity, renderSecurity, questionnaireVersion };
})();
