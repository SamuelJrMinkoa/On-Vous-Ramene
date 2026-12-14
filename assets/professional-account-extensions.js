(function () {
  const client = window.ovrSupabase;
  const form = document.getElementById("signup-form");
  const notice = document.getElementById("portal-notice");
  const confirmation = document.getElementById("signup-confirmation");
  const resendConfirmation = document.getElementById("professional-resend-confirmation");
  if (!form || !notice) return;

  const say = (text, bad = false) => {
    notice.textContent = text;
    notice.classList.toggle("is-error", bad);
    notice.classList.toggle("is-success", !bad);
  };
  const label = (title, name, attributes = {}) => {
    const wrapper = document.createElement("label");
    wrapper.append(document.createTextNode(title));
    const input = document.createElement("input");
    input.name = name;
    for (const [key, value] of Object.entries(attributes)) input.setAttribute(key, value);
    wrapper.append(input);
    return wrapper;
  };
  const submitButton = form.querySelector('button[type="submit"]');

  if (!form.elements.namedItem("siret")) form.insertBefore(label("SIRET (14 chiffres)", "siret", { inputmode: "numeric", pattern: "[0-9 ]{14,17}", maxlength: "17", required: "required" }), submitButton);
  if (!form.elements.namedItem("address")) form.insertBefore(label("Adresse de l’entreprise", "address", { autocomplete: "street-address", required: "required" }), submitButton);
  if (!form.elements.namedItem("password_confirm")) form.insertBefore(label("Confirmer le mot de passe", "password_confirm", { type: "password", autocomplete: "new-password", minlength: "12", required: "required" }), submitButton);

  for (const [name, phrase] of [["terms_accepted", "J’accepte les CGU."], ["privacy_accepted", "J’accepte la politique de confidentialité."]]) {
    if (form.elements.namedItem(name)) continue;
    const consent = document.createElement("label");
    consent.className = "consent-row";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.name = name;
    checkbox.required = true;
    const text = document.createElement("span");
    text.textContent = phrase;
    consent.append(checkbox, text);
    form.insertBefore(consent, submitButton);
  }

  const heading = form.querySelector("h3");
  if (heading) heading.textContent = "Créer un compte professionnel";
  const businessForm = document.getElementById("business-form");
  if (businessForm && !businessForm.elements.namedItem("siret")) {
    businessForm.insertBefore(label("SIRET (14 chiffres)", "siret", { inputmode: "numeric", pattern: "[0-9 ]{14,17}", maxlength: "17", required: "required" }), businessForm.querySelector('button[type="submit"]'));
  }

  const workspace = document.getElementById("professional-workspace");
  if (workspace && !document.getElementById("professional-modules")) {
    const modules = document.createElement("section");
    modules.id = "professional-modules";
    modules.className = "portal-card";
    modules.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> ESPACE ENTREPRISE</p><h2>Gestion professionnelle</h2></div><img class="enterprise-keys-illustration" src="assets/quokka-remise-cles.png" alt="Le Quokka OVR Entreprise remet les clés au client" loading="lazy"></div><div class="dashboard-grid"><a href="https://onvousramene.simplybook.it/v2/" target="_blank" rel="noopener">Réserver un trajet</a><button type="button" data-pro-coming>Mes réservations</button><button type="button" data-pro-coming>Historique des courses</button><button type="button" data-pro-coming>Mes factures</button><button type="button" data-pro-coming>Collaborateurs · structure à venir</button><a href="#profile-form">Paramètres du compte</a></div><p class="portal-copy">Les rubriques sans données restent en préparation et ne présentent aucun historique ou document fictif.</p>';
    workspace.prepend(modules);
    modules.addEventListener("click", (event) => {
      if (event.target.matches("[data-pro-coming]")) say("Cette rubrique n’est pas encore reliée à une source de données OVR.");
    });
  }

  const signupGate = document.createElement("p");
  signupGate.className = "account-switch";
  signupGate.innerHTML = 'Le choix du type de compte se fait avant l’inscription. <a href="choix-compte.html">Choisir mon espace</a>';
  form.before(signupGate);
  const signupSelected = document.body.dataset.professionalSignup === "true"
    || (location.hash === "#inscription" && sessionStorage.getItem("ovr-signup-type") === "professional");
  form.hidden = !signupSelected;
  signupGate.hidden = signupSelected;
  if (!signupSelected) {
    const link = document.createElement("a");
    link.className = "portal-text-button";
    link.href = "choix-compte.html";
    link.textContent = "Créer un compte";
    document.getElementById("login-form")?.append(link);
  }

  const oauthConsent = document.createElement("label");
  oauthConsent.className = "consent-row oauth-consent";
  oauthConsent.innerHTML = '<input type="checkbox"><span>Pour créer un nouveau compte, j’accepte les CGU et la politique de confidentialité.</span>';
  document.getElementById("google-login").before(oauthConsent);

  const appleButton = document.createElement("button");
  appleButton.type = "button";
  appleButton.id = "apple-login";
  appleButton.className = "button button-secondary google-auth social-button apple-button";
  appleButton.innerHTML = '<svg class="brand-auth-mark apple-svg" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.37 12.14c.02 2.2 1.93 2.93 1.95 2.94-.02.05-.3 1.02-1 2.02-.6.86-1.22 1.72-2.2 1.74-.96.02-1.27-.56-2.37-.56-1.1 0-1.45.54-2.36.58-.95.04-1.67-.93-2.27-1.78-1.23-1.78-2.17-5.03-.9-7.22.63-1.09 1.76-1.78 2.98-1.8.93-.02 1.8.63 2.37.63.57 0 1.64-.78 2.77-.67.47.02 1.8.19 2.65 1.43-.07.04-1.58.92-1.62 2.69ZM14.55 5.3c.5-.6.84-1.44.75-2.27-.72.03-1.6.48-2.12 1.08-.47.53-.88 1.38-.77 2.2.81.06 1.64-.41 2.14-1.01Z"/></svg> Continuer avec Apple';
  document.getElementById("google-login").after(appleButton);
  const googleButton = document.getElementById("google-login");
  googleButton.classList.add("social-button");
  googleButton.innerHTML = '<svg class="brand-auth-mark" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.05 5.05 0 0 1-2.2 3.31v2.77h3.57c2.08-1.92 3.27-4.75 3.27-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.99.66-2.25 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.15v2.84A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.15a11 11 0 0 0 0 9.88z"/><path fill="#EA4335" d="M12 5.37c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.1 14.97 1 12 1a11 11 0 0 0-9.85 6.06L5.84 9.9C6.71 7.3 9.14 5.37 12 5.37z"/></svg> Continuer avec Google';

  googleButton.addEventListener("click", (event) => {
    if (!oauthConsent.querySelector("input").checked) {
      event.preventDefault();
      event.stopImmediatePropagation();
      say("Acceptez les conditions avant de continuer avec Google.", true);
      return;
    }
    sessionStorage.setItem("ovr-auth-type", "professional");
    sessionStorage.setItem("ovr-oauth-consent", "yes");
  }, true);

  const oauth = async (provider) => {
    if (!client) return say(window.ovrSupabaseSetupError || "Supabase n’est pas configuré.", true);
    if (!oauthConsent.querySelector("input").checked) return say("Acceptez les conditions avant de continuer avec un compte externe.", true);
    sessionStorage.setItem("ovr-auth-type", "professional");
    sessionStorage.setItem("ovr-oauth-consent", "yes");
    const { error } = await client.auth.signInWithOAuth({ provider, options: { redirectTo: new URL("espace-professionnel.html", location.href).href } });
    if (error) say(error.message, true);
  };
  appleButton.addEventListener("click", () => oauth("apple"));

  const completeCompany = async (accountData) => {
    const siret = String(accountData.siret || "").replace(/\D/g, "");
    if (siret.length !== 14) throw new Error("Le SIRET doit contenir 14 chiffres.");
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData.session) throw new Error("La session est expirée, reconnectez-vous.");
    const { error } = await client.rpc("complete_ovr_registration", {
      account_type: "professional",
      account_data: { ...accountData, business_phone: accountData.business_phone || accountData.phone || "", siret, terms_accepted: true, privacy_accepted: true },
    });
    if (error) throw error;
    sessionStorage.removeItem("ovr-auth-type");
    sessionStorage.removeItem("ovr-oauth-consent");
    sessionStorage.removeItem("ovr-signup-type");
  };

  // Capture before the legacy submit listener in professional-portal.js so a signup is sent only once.
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!client) return say(window.ovrSupabaseSetupError || "Supabase n’est pas configuré.", true);
    const data = Object.fromEntries(new FormData(form));
    if (data.password !== data.password_confirm) return say("Les deux mots de passe ne correspondent pas.", true);
    const siret = data.siret.replace(/\D/g, "");
    if (siret.length !== 14) return say("Le SIRET doit contenir 14 chiffres.", true);
    if (!form.elements.namedItem("terms_accepted").checked || !form.elements.namedItem("privacy_accepted").checked) return say("Les deux consentements sont requis.", true);

    if (form.dataset.oauthCompletion === "yes") {
      try {
        say("Finalisation du compte professionnel…");
        await completeCompany({ first_name: data.first_name, last_name: data.last_name, phone: data.phone, business_name: data.business_name, siret, address: data.address });
        location.replace("espace-professionnel.html");
      } catch (error) { say(error.message, true); }
      return;
    }

    say("Création du compte professionnel…");
    const options = {
      emailRedirectTo: new URL("espace-professionnel.html", location.href).href,
      data: { account_type: "professional", first_name: data.first_name, last_name: data.last_name, phone: data.phone, business_name: data.business_name, siret, address: data.address, terms_accepted: true, privacy_accepted: true },
    };
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const { data: result, error } = await client.auth.signUp({ email: data.email.trim(), password: data.password, options });
      if (error) return say(frenchAuthError(error), true);
      if (!result?.user) return say("Supabase n’a pas confirmé la création du compte. Réessayez.", true);
      sessionStorage.setItem("ovr-pending-professional-email", data.email.trim());
      sessionStorage.removeItem("ovr-signup-type");
      if (!result.session) {
        form.hidden = true;
        document.querySelector(".social-login")?.setAttribute("hidden", "");
        document.querySelector(".account-divider")?.setAttribute("hidden", "");
        if (confirmation) confirmation.hidden = false;
        if (resendConfirmation) resendConfirmation.hidden = false;
        say("Votre compte a été créé. Vérifiez votre boîte e-mail pour confirmer l’adresse et activer l’accès professionnel.");
        return;
      }
      say("Compte créé. Ouverture de votre espace professionnel…");
      location.replace("espace-professionnel.html");
    } catch (_) {
      say("La création n’a pas abouti. Vérifiez votre connexion Internet puis réessayez.", true);
    } finally { if (submit) submit.disabled = false; }
  }, true);

  function frenchAuthError(error) {
    const detail = String(error?.message || "").toLowerCase();
    if (detail.includes("already registered") || detail.includes("already been registered")) return "Cette adresse ne peut pas être inscrite. Essayez de vous connecter ou de réinitialiser votre mot de passe.";
    if (detail.includes("password") && (detail.includes("weak") || detail.includes("least"))) return "Choisissez un mot de passe plus robuste (12 caractères minimum).";
    if (detail.includes("rate limit") || detail.includes("too many")) return "Trop de tentatives. Patientez quelques minutes avant de réessayer.";
    return "La création du compte a échoué. Vérifiez les informations saisies puis réessayez. Si le problème persiste, contactez OVR.";
  }

  resendConfirmation?.addEventListener("click", async () => {
    const email = sessionStorage.getItem("ovr-pending-professional-email");
    if (!email) return say("Recommencez l’inscription ou contactez OVR pour demander un nouveau lien.", true);
    resendConfirmation.disabled = true;
    try {
      const { error } = await client.auth.resend({ type: "signup", email, options: { emailRedirectTo: new URL("/espace-professionnel.html", location.origin).href } });
      say(error ? "Le renvoi a échoué. Réessayez plus tard ou contactez OVR." : "Si l’inscription attend une confirmation, un nouvel e-mail va être envoyé.", !!error);
    } catch (_) { say("Le renvoi a échoué. Vérifiez votre connexion puis réessayez.", true); }
    finally { resendConfirmation.disabled = false; }
  });

  const prepareOAuthCompany = async (session) => {
    if (!session?.user || sessionStorage.getItem("ovr-auth-type") !== "professional" || sessionStorage.getItem("ovr-oauth-consent") !== "yes") return;
    const { data: roleRow, error } = await client.from("user_roles").select("role").eq("user_id", session.user.id).maybeSingle();
    if (error) return say("Nous n’avons pas pu vérifier le type de ce compte. Réessayez.", true);
    if (roleRow?.role === "customer") { location.replace("espace-personnel.html"); return; }
    if (roleRow?.role === "admin") { location.replace("administration.html"); return; }
    if (roleRow?.role === "professional") {
      const { data: existingBusiness, error: businessError } = await client.from("businesses").select("id").eq("owner_id", session.user.id).maybeSingle();
      if (businessError) return say("Nous n’avons pas pu vérifier les informations de l’entreprise. Réessayez.", true);
      if (existingBusiness) { location.replace("espace-professionnel.html"); return; }
    }
    const email = form.elements.namedItem("email");
    email.value = session.user.email || "";
    email.readOnly = true;
    const metadata = session.user.user_metadata || {};
    for (const [name, value] of Object.entries({ first_name: metadata.first_name || metadata.given_name, last_name: metadata.last_name || metadata.family_name, business_name: metadata.business_name, address: metadata.address, phone: metadata.phone, siret: metadata.siret })) {
      const field = form.elements.namedItem(name);
      if (field && value) field.value = value;
    }
    for (const name of ["password", "password_confirm"]) {
      const field = form.elements.namedItem(name);
      field.closest("label").hidden = true;
      field.required = false;
    }
    form.dataset.oauthCompletion = "yes";
    form.hidden = false;
    signupGate.hidden = true;
    document.getElementById("auth-panel").hidden = false;
    workspace.hidden = true;
    form.querySelector("h3").textContent = "Compléter le compte professionnel";
    say("Complétez les informations de votre entreprise pour finaliser votre inscription.");
  };
  if (client) {
    client.auth.getSession().then(({ data, error }) => {
      if (error) return say(error.message, true);
      prepareOAuthCompany(data.session);
    });
    client.auth.onAuthStateChange((event, session) => {
      if (event !== "INITIAL_SESSION") setTimeout(() => prepareOAuthCompany(session), 0);
    });
  }
})();
