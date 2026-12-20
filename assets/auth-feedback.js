(function () {
  const normalize = (error, fallback = "Une erreur est survenue. Veuillez réessayer dans quelques instants.") => {
    const code = String(error?.code || "").toLowerCase();
    const detail = String(error?.message || "").toLowerCase();
    if (code === "email_not_confirmed" || /email[^\n]*not[^\n]*confirm|email_not_confirmed/.test(detail)) {
      return "Veuillez confirmer votre adresse e-mail pour accéder à votre compte.";
    }
    if (code === "invalid_credentials" || code === "user_not_found" || code === "invalid_grant" || /invalid login credentials|invalid credentials/.test(detail)) {
      return "Adresse e-mail ou mot de passe incorrect.";
    }
    if (code === "weak_password" || /weak password|password is too short/.test(detail)) {
      return "Choisissez un mot de passe d’au moins 12 caractères.";
    }
    if (code === "over_email_send_rate_limit" || code === "over_request_rate_limit" || /rate limit|too many requests/.test(detail)) {
      return "Trop de demandes ont été effectuées. Attendez quelques minutes avant de réessayer.";
    }
    if (error?.name === "TypeError" || /failed to fetch|network|timeout/.test(detail)) {
      return "La connexion est temporairement indisponible. Veuillez réessayer dans quelques instants.";
    }
    return fallback;
  };

  const show = (form, text, isError = true) => {
    const node = form?.querySelector("[data-auth-feedback]");
    if (!node) return;
    node.textContent = String(text || "");
    node.hidden = !text;
    node.classList.toggle("is-error", !!isError);
    node.classList.toggle("is-success", !isError);
    if (text && isError) {
      requestAnimationFrame(() => {
        const bounds = node.getBoundingClientRect();
        if (bounds.top < 0 || bounds.bottom > window.innerHeight) node.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    }
  };

  window.ovrAuthFeedback = Object.freeze({ show, normalize });
})();
