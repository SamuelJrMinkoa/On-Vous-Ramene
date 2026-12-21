const ORIGIN = "https://onvousramene.com";
const ADMIN_ORIGIN = "https://admin.onvousramene.com";

const BRANDS = {
  customer: {
    name: "myOVR",
    logo: `${ORIGIN}/assets/myovr_logo_grandpublic.png`,
    color: "#6424d8",
    accent: "#21cbe0",
    background: "#f6f2ff",
    card: "#ffffff",
    text: "#24113c",
    signature: "L’équipe myOVR",
  },
  professional: {
    name: "OVR Club",
    logo: `${ORIGIN}/assets/ovrclub_logo_entreprise-dark.png`,
    color: "#0c0b09",
    accent: "#e5bf54",
    background: "#f4f1e8",
    card: "#11100d",
    text: "#fffaf0",
    signature: "L’équipe OVR Club",
  },
  admin: {
    name: "OVR Admin",
    logo: `${ORIGIN}/assets/logo-ovr-transparent.png`,
    color: "#173047",
    accent: "#3bbbd0",
    background: "#eef3f6",
    card: "#ffffff",
    text: "#172b3b",
    signature: "L’équipe OVR",
  },
};

const ACTIONS = {
  signup: { subject: "Confirmez votre adresse e-mail", title: "Confirmez votre adresse e-mail", message: "Finalisez la création de votre compte en confirmant votre adresse e-mail." , button: "Confirmer mon adresse e-mail" },
  invite: { subject: "Votre invitation OVR", title: "Vous êtes invité(e) à rejoindre OVR", message: "Une invitation vous attend. Confirmez votre adresse pour continuer.", button: "Accepter l’invitation" },
  recovery: { subject: "Réinitialisez votre mot de passe", title: "Réinitialisation du mot de passe", message: "Une demande de réinitialisation a été faite pour votre compte. Choisissez un nouveau mot de passe.", button: "Réinitialiser mon mot de passe" },
  magiclink: { subject: "Votre lien de connexion OVR", title: "Connexion à votre espace", message: "Utilisez ce lien sécurisé pour accéder à votre espace OVR.", button: "Me connecter" },
  email_change: { subject: "Confirmez votre changement d’adresse e-mail", title: "Changement d’adresse e-mail", message: "Confirmez la modification de l’adresse e-mail de votre compte.", button: "Confirmer le changement" },
  reauthentication: { subject: "Votre code de vérification OVR", title: "Vérification de votre identité", message: "Saisissez ce code dans la page OVR pour confirmer votre identité." },
  password_changed_notification: { subject: "Votre mot de passe a été modifié", title: "Mot de passe modifié", message: "Le mot de passe de votre compte OVR vient d’être modifié. Si vous n’êtes pas à l’origine de cette action, contactez l’assistance OVR." },
  email_changed_notification: { subject: "L’adresse e-mail de votre compte a changé", title: "Adresse e-mail modifiée", message: "L’adresse e-mail associée à votre compte OVR vient d’être modifiée. Si vous n’êtes pas à l’origine de cette action, contactez l’assistance OVR." },
  phone_changed_notification: { subject: "Le numéro de téléphone de votre compte a changé", title: "Numéro de téléphone modifié", message: "Le numéro de téléphone associé à votre compte OVR vient d’être modifié." },
  identity_linked_notification: { subject: "Une méthode de connexion a été ajoutée", title: "Méthode de connexion ajoutée", message: "Une nouvelle méthode de connexion a été associée à votre compte OVR." },
  identity_unlinked_notification: { subject: "Une méthode de connexion a été retirée", title: "Méthode de connexion retirée", message: "Une méthode de connexion a été retirée de votre compte OVR." },
  mfa_factor_enrolled_notification: { subject: "Une méthode de vérification a été ajoutée", title: "Vérification renforcée activée", message: "Une nouvelle méthode de vérification a été ajoutée à votre compte OVR." },
  mfa_factor_unenrolled_notification: { subject: "Une méthode de vérification a été retirée", title: "Vérification renforcée modifiée", message: "Une méthode de vérification a été retirée de votre compte OVR." },
};

export function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

export function getBrand(space) {
  return BRANDS[space] || null;
}

export function resolveSpace(metadata = {}, trustedRole = "", requestedRedirect = "") {
  if (trustedRole === "admin") return "admin";
  // The explicitly selected public portal determines the message branding for
  // shared email addresses. This affects presentation only, never permissions.
  try {
    const url = new URL(requestedRedirect);
    if ([ORIGIN, "https://www.onvousramene.com"].includes(url.origin)) {
      if (["/espace-professionnel.html", "/mot-de-passe-oublie-professionnel.html"].includes(url.pathname)) return "professional";
      if (["/espace-personnel.html", "/mot-de-passe-oublie.html"].includes(url.pathname)) return "customer";
      if (url.pathname === "/reinitialiser-mot-de-passe.html" && ["customer", "professional"].includes(url.searchParams.get("space"))) return url.searchParams.get("space");
    }
  } catch { /* use trusted account metadata below */ }
  const claimed = metadata.account_type;
  if (claimed === "customer" || claimed === "professional") return claimed;
  if (trustedRole === "customer" || trustedRole === "professional") return trustedRole;
  return null;
}

export function resolveRedirect(space, action, requested = "") {
  const fallbackOrigin = space === "admin" ? ADMIN_ORIGIN : ORIGIN;
  const fallbackPath = space === "customer" ? "/espace-personnel.html"
    : space === "professional" ? "/espace-professionnel.html" : "/";
  if (!requested) return `${fallbackOrigin}${fallbackPath}`;

  let url;
  try { url = new URL(requested); } catch { return `${fallbackOrigin}${fallbackPath}`; }
  const allowedOrigin = space === "admin"
    ? url.origin === ADMIN_ORIGIN
      || (url.origin === ORIGIN && url.pathname === "/reinitialiser-mot-de-passe.html" && url.searchParams.get("space") === "admin")
    : [ORIGIN, "https://www.onvousramene.com"].includes(url.origin);
  if (!allowedOrigin) return `${fallbackOrigin}${fallbackPath}`;
  if (space === "admin") {
    const adminRecoveryPage = url.origin === ORIGIN && url.pathname === "/reinitialiser-mot-de-passe.html" && url.searchParams.get("space") === "admin";
    if (!adminRecoveryPage && url.origin !== ADMIN_ORIGIN) return `${ADMIN_ORIGIN}/`;
    if (adminRecoveryPage) return url.href;
  } else {
    const sharedReset = url.pathname === "/reinitialiser-mot-de-passe.html";
    const matchingPortal = space === "customer" ? url.pathname === "/espace-personnel.html" : url.pathname === "/espace-professionnel.html";
    const matchingRecoveryRequest = space === "customer" ? url.pathname === "/mot-de-passe-oublie.html" : url.pathname === "/mot-de-passe-oublie-professionnel.html";
    if (!sharedReset && !matchingPortal && !matchingRecoveryRequest && url.pathname !== "/") return `${fallbackOrigin}${fallbackPath}`;
    if (sharedReset && url.searchParams.has("space") && url.searchParams.get("space") !== space) return `${fallbackOrigin}${fallbackPath}`;
  }
  return url.href;
}

export function renderAuthEmail({ space, action, firstName, email, confirmationUrl = "", token = "", newEmail = "", verificationOnly = false }) {
  const brand = getBrand(space);
  if (!brand) throw new Error("Un espace OVR valide est requis.");
  const copy = verificationOnly
    ? { subject: "Code de vérification pour supprimer votre compte", title: "Vérification de votre identité", message: "Saisissez ce code dans la fenêtre de suppression de compte My OVR. Ce code ne vous connecte pas à votre espace.", button: "" }
    : ACTIONS[action] || { subject: "Information de sécurité OVR", title: "Information de sécurité", message: "Une action de sécurité liée à votre compte OVR vient d’être effectuée." };
  const name = String(firstName || "").trim();
  const greeting = name ? `Bonjour ${escapeHtml(name)},` : "Bonjour,";
  const safeEmail = escapeHtml(email || "");
  const safeNewEmail = escapeHtml(newEmail || "");
  const safeUrl = confirmationUrl ? escapeHtml(confirmationUrl) : "";
  // Supabase supplies both a signed action link and a short token for several
  // auth events. Confirmation and recovery emails are link-based in OVR: do
  // not expose a second, misleading numeric code in those messages. Keep the
  // code only for explicit identity verification (account deletion) and the
  // dedicated reauthentication event.
  const displayToken = token && (verificationOnly || action === "reauthentication") ? String(token) : "";
  const button = !verificationOnly && safeUrl && copy.button
    ? `<p style="margin:28px 0;text-align:center"><a href="${safeUrl}" style="display:inline-block;padding:15px 24px;border-radius:999px;background:${brand.accent};color:${space === "professional" ? "#11100d" : "#ffffff"};font:bold 15px Arial,sans-serif;text-decoration:none">${escapeHtml(copy.button)}</a></p>`
    : "";
  const code = displayToken ? `<div style="margin:24px auto;padding:18px 22px;max-width:260px;border:1px dashed ${brand.accent};border-radius:14px;text-align:center;font:bold 30px monospace;letter-spacing:7px;color:${brand.text}">${escapeHtml(displayToken)}</div>` : "";
  const info = action === "email_change" && safeNewEmail ? `<p>Nouvelle adresse concernée : <strong>${safeNewEmail}</strong></p>` : "";
  const html = `<!doctype html><html lang="fr"><body style="margin:0;padding:28px 12px;background:${brand.background};font-family:Arial,Helvetica,sans-serif;color:${brand.text}"><div style="max-width:600px;margin:0 auto;border-radius:20px;overflow:hidden;background:${brand.card};box-shadow:0 12px 35px rgba(20,20,30,.12)"><div style="padding:24px 28px;text-align:center;border-bottom:3px solid ${brand.accent}"><img src="${brand.logo}" alt="${escapeHtml(brand.name)}" width="180" style="display:block;width:180px;max-width:70%;height:auto;margin:0 auto"></div><main style="padding:30px 32px 26px"><p style="margin:0 0 12px;color:${brand.accent};font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase">${escapeHtml(brand.name)}</p><h1 style="margin:0 0 18px;font-size:26px;line-height:1.25;color:${brand.text}">${escapeHtml(copy.title)}</h1><p>${greeting}</p><p style="line-height:1.65">${escapeHtml(copy.message)}</p>${info}${action === "email_change" && safeEmail ? `<p>Adresse actuelle : <strong>${safeEmail}</strong></p>` : ""}${button}${code}<p style="font-size:13px;line-height:1.6;opacity:.78">Si vous n’êtes pas à l’origine de cette demande, ignorez ce message ou contactez-nous à <a href="mailto:contact@onvousramene.fr" style="color:${brand.accent}">contact@onvousramene.fr</a>.</p><p style="margin-top:26px">${escapeHtml(brand.signature)}</p></main><footer style="padding:16px 28px;background:rgba(127,127,127,.08);font-size:11px;line-height:1.5;text-align:center">OVR — On Vous Ramène · Ce message est lié à la sécurité de votre compte.</footer></div></body></html>`;
  const text = `${copy.title}\n\n${name ? `Bonjour ${name},` : "Bonjour,"}\n\n${copy.message}${newEmail ? `\nNouvelle adresse concernée : ${newEmail}` : ""}${!verificationOnly && confirmationUrl ? `\n\n${copy.button}: ${confirmationUrl}` : ""}${displayToken ? `\n\n${verificationOnly ? "Votre code de vérification" : "Code de vérification"} : ${displayToken}` : ""}\n\n${brand.signature}\nOVR — On Vous Ramène`;
  return { subject: `${brand.name} — ${copy.subject}`, html, text };
}
