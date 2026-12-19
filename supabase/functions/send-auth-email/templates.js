const ORIGIN = "https://onvousramene.com";
const ADMIN_ORIGIN = "https://admin.onvousramene.com";

const BRANDS = {
  customer: {
    name: "myOVR", logo: `${ORIGIN}/assets/myovr_logo_grandpublic.png`, color: "#6424d8",
    accent: "#21cbe0", background: "#f6f2ff", card: "#ffffff", text: "#24113c",
    signature: "L’équipe myOVR",
  },
  professional: {
    name: "OVR Club", logo: `${ORIGIN}/assets/ovrclub_logo_entreprise-dark.png`, color: "#0c0b09",
    accent: "#e5bf54", background: "#11100d", card: "#1b1915", text: "#fffaf0",
    signature: "L’équipe OVR Club – On Vous Ramène",
  },
  admin: {
    name: "OVR Admin", logo: `${ORIGIN}/assets/logo-ovr-transparent.png`, color: "#173047",
    accent: "#3bbbd0", background: "#eef3f6", card: "#ffffff", text: "#172b3b",
    signature: "L’équipe OVR",
  },
};

const CUSTOMER_ACTIONS = {
  signup: ["Confirmez votre adresse e-mail myOVR", "Activez votre compte myOVR", "Bienvenue sur myOVR. Pour activer votre compte, confirmez votre adresse e-mail à l’aide du bouton ci-dessous.", "Confirmer mon adresse e-mail"],
  invite: ["Invitation à rejoindre myOVR", "Votre invitation myOVR", "Vous avez été invité à rejoindre myOVR. Acceptez l’invitation à l’aide du bouton ci-dessous.", "Accepter l’invitation"],
  recovery: ["Réinitialisation de votre mot de passe myOVR", "Choisissez un nouveau mot de passe", "Une demande de réinitialisation a été faite pour votre compte myOVR. Utilisez le bouton ci-dessous pour choisir un nouveau mot de passe.", "Réinitialiser mon mot de passe"],
  magiclink: ["Votre lien de connexion myOVR", "Connexion sécurisée à myOVR", "Utilisez le bouton ci-dessous pour vous connecter à votre espace myOVR. Ce lien sécurisé est à usage unique.", "Me connecter à myOVR"],
  email_change: ["Confirmez le changement d’adresse de votre compte myOVR", "Vérifiez votre nouvelle adresse e-mail", "Une demande de changement d’adresse e-mail a été effectuée pour votre compte myOVR. Confirmez-la à l’aide du bouton ci-dessous.", "Confirmer le changement d’adresse"],
  reauthentication: ["Code de vérification myOVR", "Vérifiez votre identité", "Saisissez le code ci-dessous dans myOVR pour confirmer votre identité."],
  password_changed_notification: ["Votre mot de passe myOVR a été modifié", "Modification du mot de passe confirmée", "Le mot de passe de votre compte myOVR vient d’être modifié. Si vous n’êtes pas à l’origine de cette action, contactez l’assistance OVR."],
  email_changed_notification: ["L’adresse de votre compte myOVR a été modifiée", "Changement d’adresse e-mail confirmé", "L’adresse e-mail associée à votre compte myOVR vient d’être modifiée. Si vous n’êtes pas à l’origine de cette action, contactez l’assistance OVR."],
  phone_changed_notification: ["Le numéro de votre compte myOVR a été modifié", "Changement de numéro de téléphone confirmé", "Le numéro de téléphone associé à votre compte myOVR vient d’être modifié."],
  identity_linked_notification: ["Nouvelle méthode de connexion sur myOVR", "Méthode de connexion ajoutée", "Une nouvelle méthode de connexion a été associée à votre compte myOVR. Si vous n’êtes pas à l’origine de cette action, contactez l’assistance OVR."],
  identity_unlinked_notification: ["Méthode de connexion retirée de myOVR", "Méthode de connexion supprimée", "Une méthode de connexion a été retirée de votre compte myOVR. Si vous n’êtes pas à l’origine de cette action, contactez l’assistance OVR."],
  mfa_factor_enrolled_notification: ["Vérification renforcée activée sur myOVR", "Nouvelle vérification de sécurité activée", "Une méthode de vérification renforcée a été ajoutée à votre compte myOVR."],
  mfa_factor_unenrolled_notification: ["Vérification renforcée modifiée sur myOVR", "Méthode de vérification retirée", "Une méthode de vérification renforcée a été retirée de votre compte myOVR. Si vous n’êtes pas à l’origine de cette action, contactez l’assistance OVR."],
};

const PROFESSIONAL_ACTIONS = {
  signup: ["Activez votre compte professionnel OVR Club", "Confirmez l’adresse e-mail de votre entreprise", "Pour finaliser la création de votre compte OVR Club, confirmez l’adresse e-mail professionnelle à l’aide du bouton ci-dessous. L’accès à l’espace professionnel sera disponible après confirmation.", "Confirmer l’adresse e-mail professionnelle"],
  invite: ["Invitation professionnelle OVR Club", "Rejoignez le réseau OVR Club", "Vous avez été invité à rejoindre OVR Club. Vérifiez les informations de votre compte professionnel, puis acceptez l’invitation à l’aide du bouton ci-dessous.", "Accepter l’invitation"],
  recovery: ["Réinitialisation du mot de passe OVR Club", "Réinitialisez votre accès professionnel", "Une demande de réinitialisation a été effectuée pour votre compte OVR Club. Utilisez le bouton ci-dessous pour choisir un nouveau mot de passe et rétablir votre accès.", "Réinitialiser mon mot de passe"],
  magiclink: ["Lien de connexion sécurisé OVR Club", "Accédez à votre espace professionnel", "Utilisez le bouton ci-dessous pour ouvrir votre espace OVR Club. Ce lien sécurisé est à usage unique.", "Accéder à OVR Club"],
  email_change: ["Confirmation du changement d’adresse OVR Club", "Vérifiez l’adresse e-mail professionnelle", "Une demande de changement d’adresse e-mail a été enregistrée pour votre compte OVR Club. Confirmez l’adresse concernée à l’aide du bouton ci-dessous.", "Confirmer le changement d’adresse"],
  reauthentication: ["Code de vérification OVR Club", "Confirmez votre identité professionnelle", "Saisissez le code ci-dessous dans votre espace OVR Club pour confirmer votre identité et poursuivre l’opération demandée."],
  password_changed_notification: ["Mot de passe OVR Club modifié", "Modification du mot de passe professionnel", "Le mot de passe de votre compte OVR Club vient d’être modifié. Si vous n’êtes pas à l’origine de cette action, contactez immédiatement OVR."],
  email_changed_notification: ["Adresse e-mail OVR Club modifiée", "Modification de l’adresse du compte", "L’adresse e-mail associée à votre compte OVR Club vient d’être modifiée. Si vous n’êtes pas à l’origine de cette action, contactez immédiatement OVR."],
  phone_changed_notification: ["Coordonnées OVR Club modifiées", "Modification du téléphone professionnel", "Le numéro de téléphone associé à votre compte OVR Club vient d’être modifié."],
  identity_linked_notification: ["Nouvelle méthode d’accès OVR Club", "Méthode de connexion ajoutée", "Une nouvelle méthode de connexion a été associée à votre compte OVR Club. Si vous n’êtes pas à l’origine de cette action, contactez OVR."],
  identity_unlinked_notification: ["Méthode d’accès OVR Club retirée", "Méthode de connexion supprimée", "Une méthode de connexion a été retirée de votre compte OVR Club. Si vous n’êtes pas à l’origine de cette action, contactez OVR."],
  mfa_factor_enrolled_notification: ["Protection renforcée OVR Club activée", "Vérification supplémentaire activée", "Une méthode de vérification renforcée a été ajoutée à votre compte OVR Club."],
  mfa_factor_unenrolled_notification: ["Protection renforcée OVR Club modifiée", "Vérification supplémentaire retirée", "Une méthode de vérification renforcée a été retirée de votre compte OVR Club. Si vous n’êtes pas à l’origine de cette action, contactez OVR."],
};

const ADMIN_ACTIONS = {
  signup: ["Confirmez votre adresse e-mail", "Confirmez votre adresse e-mail", "Finalisez la création de votre compte en confirmant votre adresse e-mail.", "Confirmer mon adresse e-mail"],
  invite: ["Votre invitation OVR", "Vous êtes invité(e) à rejoindre OVR", "Une invitation vous attend. Confirmez votre adresse pour continuer.", "Accepter l’invitation"],
  recovery: ["Réinitialisez votre mot de passe", "Réinitialisation du mot de passe", "Une demande de réinitialisation a été faite pour votre compte. Choisissez un nouveau mot de passe.", "Réinitialiser mon mot de passe"],
  magiclink: ["Votre lien de connexion OVR", "Connexion à votre espace", "Utilisez ce lien sécurisé pour accéder à votre espace OVR.", "Me connecter"],
  email_change: ["Confirmez votre changement d’adresse e-mail", "Changement d’adresse e-mail", "Confirmez la modification de l’adresse e-mail de votre compte.", "Confirmer le changement"],
  reauthentication: ["Votre code de vérification OVR", "Vérification de votre identité", "Saisissez ce code dans la page OVR pour confirmer votre identité."],
  password_changed_notification: ["Votre mot de passe a été modifié", "Mot de passe modifié", "Le mot de passe de votre compte OVR vient d’être modifié. Si vous n’êtes pas à l’origine de cette action, contactez l’assistance OVR."],
  email_changed_notification: ["L’adresse e-mail de votre compte a changé", "Adresse e-mail modifiée", "L’adresse e-mail associée à votre compte OVR vient d’être modifiée. Si vous n’êtes pas à l’origine de cette action, contactez l’assistance OVR."],
  phone_changed_notification: ["Le numéro de téléphone de votre compte a changé", "Numéro de téléphone modifié", "Le numéro de téléphone associé à votre compte OVR vient d’être modifié."],
  identity_linked_notification: ["Une méthode de connexion a été ajoutée", "Méthode de connexion ajoutée", "Une nouvelle méthode de connexion a été associée à votre compte OVR."],
  identity_unlinked_notification: ["Une méthode de connexion a été retirée", "Méthode de connexion retirée", "Une méthode de connexion a été retirée de votre compte OVR."],
  mfa_factor_enrolled_notification: ["Une méthode de vérification a été ajoutée", "Vérification renforcée activée", "Une nouvelle méthode de vérification a été ajoutée à votre compte OVR."],
  mfa_factor_unenrolled_notification: ["Une méthode de vérification a été retirée", "Vérification renforcée modifiée", "Une méthode de vérification a été retirée de votre compte OVR."],
};

export const SUPPORTED_AUTH_ACTIONS = Object.freeze(Object.keys(CUSTOMER_ACTIONS));

export function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

export function getBrand(space) { return BRANDS[space] || null; }

export function resolveSpace(metadata = {}, trustedRole = "", requestedRedirect = "") {
  if (trustedRole === "admin") return "admin";
  try {
    const url = new URL(requestedRedirect);
    if ([ORIGIN, "https://www.onvousramene.com"].includes(url.origin)) {
      if (["/espace-professionnel.html", "/mot-de-passe-oublie-professionnel.html"].includes(url.pathname)) return "professional";
      if (["/espace-personnel.html", "/mot-de-passe-oublie.html"].includes(url.pathname)) return "customer";
      if (url.pathname === "/reinitialiser-mot-de-passe.html" && ["customer", "professional"].includes(url.searchParams.get("space"))) return url.searchParams.get("space");
    }
  } catch { /* Use trusted account metadata below. */ }
  const claimed = metadata.account_type;
  if (claimed === "customer" || claimed === "professional") return claimed;
  if (trustedRole === "customer" || trustedRole === "professional") return trustedRole;
  return null;
}

export function resolveRedirect(space, action, requested = "") {
  const fallbackOrigin = space === "admin" ? ADMIN_ORIGIN : ORIGIN;
  const fallbackPath = space === "customer" ? "/espace-personnel.html" : space === "professional" ? "/espace-professionnel.html" : "/";
  if (!requested) return `${fallbackOrigin}${fallbackPath}`;
  let url;
  try { url = new URL(requested); } catch { return `${fallbackOrigin}${fallbackPath}`; }
  const allowedOrigin = space === "admin" ? url.origin === ADMIN_ORIGIN : [ORIGIN, "https://www.onvousramene.com"].includes(url.origin);
  if (!allowedOrigin) return `${fallbackOrigin}${fallbackPath}`;
  if (space !== "admin") {
    const sharedReset = url.pathname === "/reinitialiser-mot-de-passe.html";
    const matchingPortal = space === "customer" ? url.pathname === "/espace-personnel.html" : url.pathname === "/espace-professionnel.html";
    const matchingRecoveryRequest = space === "customer" ? url.pathname === "/mot-de-passe-oublie.html" : url.pathname === "/mot-de-passe-oublie-professionnel.html";
    if (!sharedReset && !matchingPortal && !matchingRecoveryRequest && url.pathname !== "/") return `${fallbackOrigin}${fallbackPath}`;
    if (sharedReset && url.searchParams.has("space") && url.searchParams.get("space") !== space) return `${fallbackOrigin}${fallbackPath}`;
  }
  return url.href;
}

function valueOrMissing(value) {
  const valueText = String(value || "").trim();
  return valueText ? valueText : "Non renseigné";
}

export function renderAuthEmail({ space, action, firstName, email, confirmationUrl = "", token = "", newEmail = "", professional = {} }) {
  const brand = getBrand(space);
  if (!brand) throw new Error("Un espace OVR valide est requis.");
  const actionSet = space === "customer" ? CUSTOMER_ACTIONS : space === "professional" ? PROFESSIONAL_ACTIONS : ADMIN_ACTIONS;
  const [subject, title, message, buttonLabel] = actionSet[action] || ["Information de sécurité OVR", "Information de sécurité", "Une action de sécurité liée à votre compte OVR vient d’être effectuée."];
  const name = String(firstName || "").trim();
  const greeting = name ? `Bonjour ${escapeHtml(name)},` : "Bonjour,";
  const safeEmail = escapeHtml(email || "");
  const safeNewEmail = escapeHtml(newEmail || "");
  const safeUrl = confirmationUrl ? escapeHtml(confirmationUrl) : "";
  const button = safeUrl && buttonLabel
    ? `<p style="margin:28px 0;text-align:center"><a href="${safeUrl}" style="display:inline-block;padding:15px 24px;border-radius:999px;background:${brand.accent};color:${space === "professional" ? "#11100d" : "#ffffff"};font:bold 15px Arial,sans-serif;text-decoration:none">${escapeHtml(buttonLabel)}</a></p>` : "";
  const code = token ? `<div style="margin:24px auto;padding:18px 22px;max-width:260px;border:1px dashed ${brand.accent};border-radius:14px;text-align:center;font:bold 30px monospace;letter-spacing:7px;color:${brand.text}">${escapeHtml(token)}</div>` : "";
  const professionalDetails = space === "professional" ? `
    <section style="margin:0 0 24px;padding:20px 22px;border:1px solid ${brand.accent};border-radius:14px;background:#11100d;color:#fffaf0">
      <h2 style="margin:0 0 14px;color:${brand.accent};font-size:17px">Informations relatives à votre compte professionnel</h2>
      <table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.55">
        <tr><td style="padding:5px 12px 5px 0;color:#e5bf54;vertical-align:top">Raison sociale</td><td style="padding:5px 0">${escapeHtml(valueOrMissing(professional.legalName || professional.businessName))}</td></tr>
        <tr><td style="padding:5px 12px 5px 0;color:#e5bf54;vertical-align:top">SIRET</td><td style="padding:5px 0">${escapeHtml(valueOrMissing(professional.siret))}</td></tr>
        <tr><td style="padding:5px 12px 5px 0;color:#e5bf54;vertical-align:top">Représentant inscrit</td><td style="padding:5px 0">${escapeHtml(valueOrMissing(professional.representative))}</td></tr>
        <tr><td style="padding:5px 12px 5px 0;color:#e5bf54;vertical-align:top">E-mail du compte</td><td style="padding:5px 0">${escapeHtml(valueOrMissing(email))}</td></tr>
        <tr><td style="padding:5px 12px 5px 0;color:#e5bf54;vertical-align:top">Opération</td><td style="padding:5px 0">${escapeHtml(title)}</td></tr>
      </table>
    </section>` : "";
  const info = action === "email_change" && safeNewEmail ? `<p>Nouvelle adresse concernée : <strong>${safeNewEmail}</strong></p>` : "";
  const footer = space === "professional" ? "OVR Club · Réseau professionnel On Vous Ramène" : "OVR — On Vous Ramène · Ce message est lié à la sécurité de votre compte.";
  const html = `<!doctype html><html lang="fr"><body style="margin:0;padding:28px 12px;background:${brand.background};font-family:Arial,Helvetica,sans-serif;color:${brand.text}"><div style="max-width:600px;margin:0 auto;border-radius:20px;overflow:hidden;background:${brand.card};box-shadow:0 12px 35px rgba(20,20,30,.12)"><div style="padding:24px 28px;text-align:center;border-bottom:3px solid ${brand.accent};background:${space === "professional" ? "#0c0b09" : brand.card}"><img src="${brand.logo}" alt="${escapeHtml(brand.name)}" width="180" style="display:block;width:180px;max-width:70%;height:auto;margin:0 auto"></div><main style="padding:30px 32px 26px"><p style="margin:0 0 12px;color:${brand.accent};font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase">${escapeHtml(brand.name)}</p><h1 style="margin:0 0 18px;font-size:26px;line-height:1.25;color:${brand.text}">${escapeHtml(title)}</h1><p>${greeting}</p>${professionalDetails}<p style="line-height:1.65">${escapeHtml(message)}</p>${info}${action === "email_change" && safeEmail ? `<p>Adresse actuelle : <strong>${safeEmail}</strong></p>` : ""}${button}${code}<p style="font-size:13px;line-height:1.6;opacity:.78">Si vous n’êtes pas à l’origine de cette demande, ignorez ce message ou contactez-nous à <a href="mailto:contact@onvousramene.fr" style="color:${brand.accent}">contact@onvousramene.fr</a>.</p><p style="margin-top:26px">${escapeHtml(brand.signature)}</p></main><footer style="padding:16px 28px;background:rgba(127,127,127,.08);font-size:11px;line-height:1.5;text-align:center">${escapeHtml(footer)}</footer></div></body></html>`;
  const detailText = space === "professional" ? `\n\nInformations relatives à votre compte professionnel\nRaison sociale : ${valueOrMissing(professional.legalName || professional.businessName)}\nSIRET : ${valueOrMissing(professional.siret)}\nReprésentant inscrit : ${valueOrMissing(professional.representative)}\nE-mail du compte : ${valueOrMissing(email)}\nOpération : ${title}\n` : "";
  const text = `${title}\n\n${greeting}\n${detailText}\n${message}${newEmail ? `\nNouvelle adresse concernée : ${newEmail}` : ""}${confirmationUrl ? `\n\n${buttonLabel}: ${confirmationUrl}` : ""}${token ? `\n\nCode de vérification : ${token}` : ""}\n\n${brand.signature}\n${footer}`;
  return { subject: `${brand.name} — ${subject}`, html, text };
}
