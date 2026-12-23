(function () {
  const form = document.getElementById("password-reset-request");
  const notice = document.getElementById("reset-notice");
  const client = window.ovrSupabase;
  const authFeedback = window.ovrAuthFeedback;
  if (!form || !notice) return;
  form.noValidate = true;
  const space = document.body.dataset.recoverySpace;
  const say = (text, error = false) => {
    notice.textContent = text;
    notice.classList.toggle("is-error", error);
    notice.classList.toggle("is-success", !error);
  };
  if (!client) {
    authFeedback?.show(form, "Une erreur est survenue. Veuillez réessayer dans quelques instants.");
    return;
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.checkValidity()) return authFeedback?.show(form, "Veuillez compléter tous les champs obligatoires.");
    const email = form.elements.email.value.trim();
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    authFeedback?.show(form, "");
    try {
      const targetSpace = space === "driver" ? "driver" : space === "professional" ? "professional" : "customer";
      const redirectTo = new URL("/reinitialiser-mot-de-passe.html?space=" + targetSpace, location.origin).href;
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) {
        console.error("[OVR] Password reset request failed", error);
        authFeedback?.show(form, authFeedback?.normalize(error));
      } else {
        say("Si cette adresse est associée à un compte, un lien de réinitialisation vient de lui être envoyé.");
      }
    } catch (_) {
      console.error("[OVR] Password reset request failed", "unexpected exception");
      authFeedback?.show(form, "Une erreur est survenue. Veuillez réessayer dans quelques instants.");
    } finally {
      if (submit) submit.disabled = false;
    }
  });
})();
