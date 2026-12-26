(function () {
  const form = document.getElementById("password-reset-form");
  const notice = document.getElementById("reset-notice");
  const client = window.ovrSupabase;
  const authFeedback = window.ovrAuthFeedback;
  if (!form || !notice) return;
  form.noValidate = true;

  const loginPages = { driver: "/espace-chauffeur", customer: "espace-personnel.html", professional: "espace-professionnel.html", admin: "https://admin.onvousramene.com/" };
  const params = new URLSearchParams(location.search);
  const requestedSpace = params.get("space");
  const savedSpace = sessionStorage.getItem("ovr-password-recovery-space");
  const hasRequestedSpace = !!loginPages[requestedSpace];
  const space = hasRequestedSpace ? requestedSpace : savedSpace;
  const say = (text, error = false) => {
    notice.textContent = text;
    notice.classList.toggle("is-error", error);
    notice.classList.toggle("is-success", !error);
  };

  const returnToDriverSignup = space === "customer" && params.get("from") === "chauffeur";
  if (returnToDriverSignup) {
    const backLink = document.querySelector(".account-back a");
    if (backLink) {
      backLink.href = "/nouveau-chauffeur";
      backLink.textContent = "Reprendre mon inscription chauffeur";
    }
  }

  if (space === "professional") {
    document.body.classList.add("professional-theme");
    const logo = document.querySelector("#reset-brand img");
    if (logo) { logo.src = "assets/ovrclub_logo_entreprise-dark.png"; logo.alt = "OVR Club"; }
  }
  if (space === "driver") {
    const logo = document.querySelector("#reset-brand img");
    if (logo) { logo.src = "/assets/logo-ovr-transparent.png"; logo.alt = "On Vous Ramène"; }
    const brandLink = document.getElementById("reset-brand");
    if (brandLink) brandLink.href = "/espace-chauffeur";
    const backLink = document.querySelector(".account-back a");
    if (backLink) { backLink.href = "/espace-chauffeur"; backLink.textContent = "Retour à l’espace chauffeur"; }
  }
  if (space === "admin") {
    document.body.classList.add("admin-private-theme");
    const logo = document.querySelector("#reset-brand img");
    if (logo) { logo.src = "/assets/logo-ovr-transparent.png"; logo.alt = "OVR Admin"; }
    const brandLink = document.getElementById("reset-brand");
    if (brandLink) brandLink.href = "https://admin.onvousramene.com/";
    const backLink = document.querySelector(".account-back a");
    if (backLink) { backLink.href = "https://admin.onvousramene.com/"; backLink.textContent = "Retour à la connexion OVR Admin"; }
  }
  if (!client) {
    form.hidden = true;
    say("Une erreur est survenue. Veuillez réessayer dans quelques instants.", true);
    return;
  }
  if (!loginPages[space]) {
    form.hidden = true;
    say("Ouvrez le lien de réinitialisation reçu par e-mail pour choisir un nouveau mot de passe.", true);
    return;
  }

  const hasRecoveryToken = params.has("code") || params.get("type") === "recovery" || /access_token=/.test(location.hash);
  let recoverySession = false;
  let completed = false;
  const activate = (session) => {
    if (!session || completed) return;
    recoverySession = true;
    form.hidden = false;
    say("Choisissez un nouveau mot de passe.");
  };

  // Supabase consumes the one-time recovery token from the URL and emits this event.
  client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") activate(session);
  });
  client.auth.getSession().then(({ data, error }) => {
    if (error) throw error;
    // Backward compatibility for already-issued links that returned through the login page.
    if (!hasRequestedSpace && savedSpace === space && data.session) activate(data.session);
    else if (!recoverySession && !hasRecoveryToken) {
      form.hidden = true;
      say("Le lien est invalide ou expiré. Demandez un nouveau lien de réinitialisation.", true);
    }
  }).catch(() => {
    if (recoverySession) return;
    form.hidden = true;
    say("Le lien est invalide ou expiré. Demandez un nouveau lien de réinitialisation.", true);
  });
  if (hasRecoveryToken) setTimeout(() => {
    if (!recoverySession) {
      form.hidden = true;
      say("Le lien est invalide ou expiré. Demandez un nouveau lien de réinitialisation.", true);
    }
  }, 10000);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!recoverySession) return authFeedback?.show(form, "Votre session a expiré. Veuillez demander un nouveau lien de réinitialisation.");
    if (!form.checkValidity()) return authFeedback?.show(form, "Veuillez compléter tous les champs obligatoires.");
    const password = form.elements.password.value;
    if (password !== form.elements.password_confirm.value) {
      authFeedback?.show(form, "Les mots de passe ne correspondent pas.");
      return;
    }
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    authFeedback?.show(form, "");
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) {
        console.error("[OVR] Password update failed", error);
        authFeedback?.show(form, authFeedback?.normalize(error));
        return;
      }
      completed = true;
      form.hidden = true;
      try { await client.auth.signOut({ scope: "local" }); } catch (_) {}
      sessionStorage.removeItem("ovr-password-recovery-space");
      say(returnToDriverSignup
        ? "Votre mot de passe a bien été modifié. Vous pouvez reprendre votre inscription chauffeur."
        : "Votre mot de passe a bien été modifié. Redirection vers la connexion…");
      setTimeout(() => location.replace((returnToDriverSignup ? "/nouveau-chauffeur" : loginPages[space]) + "?password-updated=1"), 1200);
    } catch (error) {
      console.error("[OVR] Password update failed", error);
      authFeedback?.show(form, authFeedback?.normalize(error));
    } finally {
      if (submit && !completed) submit.disabled = false;
    }
  });
})();
