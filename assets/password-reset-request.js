(function () {
  const form = document.getElementById("password-reset-request");
  const notice = document.getElementById("reset-notice");
  const client = window.ovrSupabase;
  if (!form || !notice) return;
  const space = document.body.dataset.recoverySpace;
  const loginPage = space === "professional" ? "espace-professionnel.html" : "espace-personnel.html";
  const say = (text, error = false) => {
    notice.textContent = text;
    notice.classList.toggle("is-error", error);
    notice.classList.toggle("is-success", !error);
  };
  if (!client) {
    say(window.ovrSupabaseSetupError || "Le service de connexion n’est pas disponible.", true);
    return;
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const email = form.elements.email.value.trim();
    say("Envoi du lien sécurisé…");
    const { error } = await client.auth.resetPasswordForEmail(email, {
      redirectTo: new URL('/' + loginPage, location.origin).href,
    });
    say(error ? error.message : "Si cette adresse est associée à un compte, un lien de réinitialisation vient de lui être envoyé.", !!error);
  });
})();
