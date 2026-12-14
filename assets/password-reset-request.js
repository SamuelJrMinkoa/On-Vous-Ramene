(function () {
  const form = document.getElementById("password-reset-request");
  const notice = document.getElementById("reset-notice");
  const client = window.ovrSupabase;
  if (!form || !notice) return;
  const space = document.body.dataset.recoverySpace;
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
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    say("Envoi du lien sécurisé…");
    try {
      const targetSpace = space === "professional" ? "professional" : "customer";
      const redirectTo = new URL("/reinitialiser-mot-de-passe.html?space=" + targetSpace, location.origin).href;
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) {
        say(/rate limit|too many|429/i.test(error.message || "")
          ? "Trop de demandes ont été effectuées. Attendez quelques minutes avant de réessayer."
          : "L’envoi du lien a échoué. Vérifiez votre connexion puis réessayez.", true);
      } else {
        say("Si cette adresse est associée à un compte, un lien de réinitialisation vient de lui être envoyé.");
      }
    } catch (_) {
      say("L’envoi du lien a échoué. Vérifiez votre connexion puis réessayez.", true);
    } finally {
      if (submit) submit.disabled = false;
    }
  });
})();
