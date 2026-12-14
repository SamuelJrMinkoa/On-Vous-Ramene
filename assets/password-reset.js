(function () {
  const form = document.getElementById("password-reset-form");
  const notice = document.getElementById("reset-notice");
  const client = window.ovrSupabase;
  if (!form || !notice) return;
  const loginPages = { customer: "espace-personnel.html", professional: "espace-professionnel.html" };
  const say = (text, error = false) => {
    notice.textContent = text;
    notice.classList.toggle("is-error", error);
    notice.classList.toggle("is-success", !error);
  };
  const space = sessionStorage.getItem("ovr-password-recovery-space");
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
  client.auth.getSession().then(({ data, error }) => {
    if (error || !data.session) {
      sessionStorage.removeItem("ovr-password-recovery-space");
      form.hidden = true;
      say("Le lien est expiré ou a déjà été utilisé. Demandez-en un nouveau.", true);
      return;
    }
    form.hidden = false;
    say("Choisissez un nouveau mot de passe.");
  }).catch((error) => {
    form.hidden = true;
    say(error.message || "Impossible de vérifier le lien.", true);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const password = form.elements.password.value;
    if (password !== form.elements.password_confirm.value) return say("Les deux mots de passe ne correspondent pas.", true);
    say("Mise à jour sécurisée du mot de passe…");
    const { error } = await client.auth.updateUser({ password });
    if (error) return say(error.message, true);
    await client.auth.signOut();
    sessionStorage.removeItem("ovr-password-recovery-space");
    location.replace(loginPages[space] + "?password-updated=1");
  });
})();
