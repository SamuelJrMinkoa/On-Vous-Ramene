(function () {
  const copy = {
    admin: { name: "OVR Admin", logo: "assets/logo-ovr-transparent.png", note: "Nous envoyons un code de sécurité à l’adresse e-mail de votre compte administrateur." },
    professional: { name: "OVR Club", logo: "assets/ovrclub_logo_entreprise-dark.png", note: "Cette vérification ajoute une sécurité supplémentaire à votre connexion OVR Club. Un code temporaire est envoyé à l’adresse e-mail de votre compte professionnel." },
  };
  async function invoke(client, action, code) {
    const { data, error } = await client.functions.invoke("email-second-factor", { body: { action, ...(code ? { code } : {}) } });
    if (error || data?.error) throw new Error("La vérification de sécurité est temporairement indisponible. Réessayez dans quelques instants.");
    return data || {};
  }
  function digitMarkup() {
    return Array.from({ length: 6 }, (_, index) => `<input aria-label="Chiffre ${index + 1}" data-email-mfa-digit="${index}" type="text" inputmode="numeric" autocomplete="${index === 0 ? "one-time-code" : "off"}" pattern="[0-9]" maxlength="1" required>`).join("");
  }
  function setMessage(node, text, isError = false) {
    node.textContent = text;
    node.classList.toggle("is-error", isError);
    node.hidden = !text;
  }
  async function isVerified(client) {
    try { return Boolean((await invoke(client, "status")).verified); }
    catch (error) { console.error("[OVR] Email MFA status check failed", error); return false; }
  }
  async function show(container, client, space, onVerified) {
    const brand = copy[space];
    container.hidden = false;
    container.innerHTML = `<div class="email-mfa-panel"><img class="email-mfa-logo" src="${brand.logo}" alt="${brand.name}"><p class="email-mfa-eyebrow">VÉRIFICATION DE SÉCURITÉ</p><h2>Vérifiez votre identité</h2><p>${brand.note} Saisissez les six chiffres pour continuer.</p><form data-email-mfa-form><div class="email-mfa-digits" role="group" aria-label="Code de sécurité à six chiffres">${digitMarkup()}</div><button class="button ${space === "professional" ? "button-gold" : "button-primary"}" type="submit">Vérifier et continuer</button><div class="email-mfa-message" data-email-mfa-message role="alert" hidden></div></form><button class="email-mfa-resend" data-email-mfa-resend type="button">Renvoyer le code</button></div>`;
    const form = container.querySelector("[data-email-mfa-form]");
    const boxes = Array.from(container.querySelectorAll("[data-email-mfa-digit]"));
    const message = container.querySelector("[data-email-mfa-message]");
    const send = async () => {
      try {
        const result = await invoke(client, "send");
        setMessage(message, result.verified ? "Cette session est déjà vérifiée." : "Un code temporaire à six chiffres vient de vous être envoyé. Il expire dans 10 minutes.");
        boxes[0]?.focus({ preventScroll: true });
      } catch (error) {
        console.error("[OVR] Email MFA delivery failed", error);
        setMessage(message, error.message, true);
      }
    };
    boxes.forEach((box, index) => {
      box.addEventListener("input", () => {
        box.value = box.value.replace(/\D/g, "").slice(-1);
        if (box.value && index < boxes.length - 1) boxes[index + 1].focus();
      });
      box.addEventListener("keydown", (event) => {
        if (event.key === "Backspace" && !box.value && index > 0) boxes[index - 1].focus();
        if (event.key === "ArrowLeft" && index > 0) boxes[index - 1].focus();
        if (event.key === "ArrowRight" && index < boxes.length - 1) boxes[index + 1].focus();
      });
      box.addEventListener("paste", (event) => {
        const digits = event.clipboardData?.getData("text")?.replace(/\D/g, "").slice(0, 6) || "";
        if (!digits) return;
        event.preventDefault();
        digits.split("").forEach((digit, position) => { if (boxes[position]) boxes[position].value = digit; });
        boxes[Math.min(digits.length, boxes.length) - 1]?.focus();
      });
    });
    container.querySelector("[data-email-mfa-resend]")?.addEventListener("click", (event) => { const button = event.currentTarget; button.disabled = true; send().finally(() => window.setTimeout(() => { button.disabled = false; }, 60_000)); });
    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const code = boxes.map((box) => box.value).join("");
      if (!/^\d{6}$/.test(code)) { setMessage(message, "Saisissez les six chiffres du code reçu par e-mail.", true); return; }
      const button = form.querySelector("button[type=submit]"); button.disabled = true;
      try {
        await invoke(client, "verify", code);
        await onVerified();
      } catch (error) {
        console.error("[OVR] Email MFA verification failed", error);
        setMessage(message, "Code incorrect ou expiré. Vérifiez les six chiffres ou demandez un nouveau code.", true);
        button.disabled = false;
      }
    });
    await send();
  }
  window.OVREmailMfa = { isVerified, show };
})();
