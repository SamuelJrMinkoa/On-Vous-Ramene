(function () {
  const client = window.ovrSupabase;
  const form = document.getElementById("signup-form");
  const emailInUse = "Cette adresse mail est déjà utilisée";
  const isAddressConflict = error => error?.details === "OVR_CLUB_EMAIL_IN_USE" || error?.message === emailInUse;
  const normalizeEmail = value => String(value || "").trim().toLowerCase();
  async function checkSignedInAddress(email) {
    const config = window.OVR_SUPABASE_CONFIG;
    if (!config?.url || !config.anonKey || !window.supabase) return false;
    const host = new URL(config.url).hostname;
    const keys = ["sb-" + host.split(".")[0] + "-auth-token", "ovr-driver-" + host + "-auth"];
    for (const storageKey of keys) {
      // Only inspect a session already present on this device. The result is
      // scoped to that verified user, never to an arbitrary input address.
      if (!localStorage.getItem(storageKey)) continue;
      const sessionClient = window.supabase.createClient(config.url, config.anonKey, {
        auth: { storageKey, persistSession:true, autoRefreshToken:false, detectSessionInUrl:false }
      });
      const { data: who, error } = await sessionClient.auth.getUser();
      if (error || normalizeEmail(who?.user?.email) !== email || !who?.user?.email_confirmed_at) continue;
      const { data, error: policyError } = await sessionClient.rpc("ovr_club_registration_address_blocked_self");
      if (policyError) continue; // Server provisioning remains authoritative.
      if (data === true) return true;
    }
    return false;
  }

  const notice = document.getElementById("portal-notice");
  const authFeedback = window.ovrAuthFeedback;
  if (form) form.noValidate = true;
  if (!form || !notice) return;

  const say = (text, bad = false) => {
    if (/supabase|postgrest|postgres|schema cache|row-level security|jwt|permission denied|relation .* does not exist/i.test(String(text))) text = "La demande n’a pas abouti. Réessayez dans quelques instants.";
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

  const googleButton = document.getElementById("google-login");
  googleButton.classList.add("social-button");
  googleButton.innerHTML = '<svg class="brand-auth-mark" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.05 5.05 0 0 1-2.2 3.31v2.77h3.57c2.08-1.92 3.27-4.75 3.27-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.99.66-2.25 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.15v2.84A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.15a11 11 0 0 0 0 9.88z"/><path fill="#EA4335" d="M12 5.37c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.1 14.97 1 12 1a11 11 0 0 0-9.85 6.06L5.84 9.9C6.71 7.3 9.14 5.37 12 5.37z"/></svg> Continuer avec Google';

  googleButton.addEventListener("click", async (event) => {
    event.preventDefault();
    if (!client) return say("Le service est temporairement indisponible. Réessayez dans quelques instants.", true);
    sessionStorage.setItem("ovr-auth-type", "professional");
    sessionStorage.setItem("ovr-oauth-flow", "professional");
    sessionStorage.setItem("ovr-oauth-consent", "yes");
    const { error } = await client.auth.signInWithOAuth({ provider: "google", options: { redirectTo: new URL("creation-compte-professionnel.html?oauth=1", location.origin).href } });
    if (error) say("La connexion Google n’a pas pu démarrer. Réessayez.", true);
  });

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
    if (!client) return authFeedback?.show(form, "Une erreur est survenue. Veuillez réessayer dans quelques instants.");
    const data = Object.fromEntries(new FormData(form));
    if (!form.checkValidity()) return authFeedback?.show(form, "Veuillez compléter tous les champs obligatoires.");
    if (data.password !== data.password_confirm) return authFeedback?.show(form, "Les mots de passe ne correspondent pas.");
    const siret = data.siret.replace(/\D/g, "");
    if (siret.length !== 14) return authFeedback?.show(form, "Veuillez saisir un numéro SIRET composé de 14 chiffres.");
    if (!form.elements.namedItem("terms_accepted").checked || !form.elements.namedItem("privacy_accepted").checked) return authFeedback?.show(form, "Veuillez accepter les conditions et la politique de confidentialité.");
    authFeedback?.show(form, "");

    if (form.dataset.oauthCompletion === "yes") {
      try {
        say("Finalisation du compte professionnel…");
        await completeCompany({ first_name: data.first_name, last_name: data.last_name, phone: data.phone, business_name: data.business_name, siret, address: data.address });
        location.replace("espace-professionnel.html");
      } catch (error) { authFeedback?.show(form, isAddressConflict(error) ? emailInUse : authFeedback?.normalize(error)); }
      return;
    }

    say("Création du compte professionnel…");
    const options = {
      emailRedirectTo: new URL("espace-professionnel.html?email-confirmed=1", location.origin).href,
      data: { account_type: "professional", first_name: data.first_name, last_name: data.last_name, phone: data.phone, business_name: data.business_name, siret, address: data.address, terms_accepted: true, privacy_accepted: true },
    };
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const email = normalizeEmail(data.email);
      const occupied = await checkSignedInAddress(email).catch(() => false);
      if (occupied) { say(emailInUse, true); return authFeedback?.show(form, emailInUse); }
      const { data: result, error } = await client.auth.signUp({ email, password: data.password, options });
      if (error) { console.error("[OVR Club] Signup rejected", error); return authFeedback?.show(form, frenchAuthError(error)); }
      if (!result?.user) return authFeedback?.show(form, "Une erreur est survenue. Veuillez réessayer dans quelques instants.");
      sessionStorage.removeItem("ovr-signup-type");
      if (!result.session || !result.user.email_confirmed_at) {
        const pendingEmail = data.email.trim();
        sessionStorage.setItem("ovr-professional-pending-email", pendingEmail);
        // Supabase intentionally gives an indistinguishable response for some
        // repeated signups. Do not retry an identity-less response or expose
        // whether it is an existing confirmed address.
        if (result.user.identities?.length !== 0 && !result.user.confirmation_sent_at) {
          await client.auth.resend({ type: "signup", email: pendingEmail, options: { emailRedirectTo: new URL("/espace-professionnel.html?email-confirmed=1", location.origin).href } }).catch(() => {});
        }
        location.replace("espace-professionnel.html?signup=confirmation");
        return;
      }
      say("Compte créé. Ouverture de votre OVR Club…");
      location.replace("espace-professionnel.html");
    } catch (error) {
      console.error("[OVR Club] Signup request failed", error);
      authFeedback?.show(form, authFeedback?.normalize(error));
    } finally { if (submit) submit.disabled = false; }
  }, true);

  function frenchAuthError(error) {
    const detail = String(error?.message || "").toLowerCase();
    if (detail.includes("already registered") || detail.includes("already been registered")) return "Cette adresse ne peut pas être inscrite. Essayez de vous connecter ou de réinitialiser votre mot de passe.";
    if (detail.includes("password") && (detail.includes("weak") || detail.includes("least"))) return "Choisissez un mot de passe plus robuste (12 caractères minimum).";
    if (detail.includes("rate limit") || detail.includes("too many")) return "Trop de tentatives. Patientez quelques minutes avant de réessayer.";
    return authFeedback?.normalize(error) || "Une erreur est survenue. Veuillez réessayer dans quelques instants.";
  }

  const prepareOAuthCompany = async (session) => {
    if (!session?.user || sessionStorage.getItem("ovr-auth-type") !== "professional" || sessionStorage.getItem("ovr-oauth-consent") !== "yes") return;
    const { data: roleRow, error } = await client.from("user_roles").select("role").eq("user_id", session.user.id).maybeSingle();
    if (error) return say("Nous n’avons pas pu vérifier le type de ce compte. Réessayez.", true);
    const { data: blocked, error: checkError } = await client.rpc("ovr_club_registration_address_blocked_self");
    if (checkError) return say("Nous n’avons pas pu vérifier cette adresse. Réessayez.", true);
    if (blocked === true || roleRow?.role === "customer") {
      await client.auth.signOut({ scope: "local" });
      sessionStorage.removeItem("ovr-auth-type");
      sessionStorage.removeItem("ovr-oauth-consent");
      form.hidden = true;
      signupGate.hidden = false;
      document.getElementById("auth-panel").hidden = false;
      say(emailInUse, true);
      return;
    }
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
    // The signup page does not include the workspace dashboard.
    if (workspace) workspace.hidden = true;
    const completionHeading = form.querySelector("h3");
    if (completionHeading) completionHeading.textContent = "Compléter le compte professionnel";
    say("Complétez les informations de votre entreprise pour finaliser votre inscription.");
  };
  if (client) {
    client.auth.getSession().then(({ data, error }) => {
      if (error) { console.error("[OVR Club] OAuth session check failed", error); return authFeedback?.show(form, authFeedback?.normalize(error)); }
      prepareOAuthCompany(data.session);
    });
    client.auth.onAuthStateChange((event, session) => {
      if (event !== "INITIAL_SESSION") setTimeout(() => prepareOAuthCompany(session), 0);
    });
  }
})();
