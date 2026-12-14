(function () {
  const form = document.getElementById("password-reset-form");
  const notice = document.getElementById("reset-notice");
  const client = window.ovrSupabase;
  if (!form || !notice) return;

  const loginPages = { customer: "espace-personnel.html", professional: "espace-professionnel.html" };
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

  if (space === "professional") {
    document.body.classList.add("professional-theme");
    const logo = document.querySelector("#reset-brand img");
    if (logo) { logo.src = "assets/logo-ovr-entreprise-official.png"; logo.alt = "OVR Professionnel"; }
  }
  if (!client) {
    form.hidden = true;
    say(window.ovrSupabaseSetupError || "Le service de connexion n’est pas disponible.", true);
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
    if (!recoverySession || !form.reportValidity()) return;
    const password = form.elements.password.value;
    if (password !== form.elements.password_confirm.value) {
      say("Les deux mots de passe ne correspondent pas.", true);
      return;
    }
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    say("Mise à jour sécurisée du mot de passe…");
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) {
        say(/password.*(weak|short|least)|weak password/i.test(error.message || "")
          ? "Choisissez un mot de passe plus long et plus difficile à deviner."
          : "Le mot de passe n’a pas pu être modifié. Le lien a peut-être expiré ; demandez-en un nouveau.", true);
        return;
      }
      completed = true;
      form.hidden = true;
      try { await client.auth.signOut({ scope: "local" }); } catch (_) {}
      sessionStorage.removeItem("ovr-password-recovery-space");
      say("Votre mot de passe a bien été modifié. Redirection vers la connexion…");
      setTimeout(() => location.replace(loginPages[space] + "?password-updated=1"), 1200);
    } catch (_) {
      say("Une erreur est survenue. Le lien est peut-être expiré ; demandez-en un nouveau.", true);
    } finally {
      if (submit && !completed) submit.disabled = false;
    }
  });
})();
