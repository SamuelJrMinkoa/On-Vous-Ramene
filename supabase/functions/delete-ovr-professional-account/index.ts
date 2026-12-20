import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://onvousramene.com", "https://www.onvousramene.com"]);
const codeKey = "ovr_professional_deletion_code";
const allowedReasons = new Set(["not_using", "privacy", "other", "no_answer"]);

function reply(body: unknown, status: number, origin: string | null) {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char] || char);
}

function clubSender(sender: string) {
  const address = sender.match(/<([^>]+)>/)?.[1]?.trim() || sender.trim();
  return `OVR Club <${address}>`;
}

function tokenAal(token: string) {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, "="))).aal;
  } catch { return "aal1"; }
}

async function digest(secret: string, userId: string, email: string, code: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const result = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${userId}:${email.toLowerCase()}:${code}`)));
  return [...result].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function equal(left: string, right: string) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return diff === 0;
}

async function sendCode(email: string, firstName: string, code: string, sender: string) {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) throw new Error("resend_not_configured");
  const greeting = firstName ? `Bonjour ${escapeHtml(firstName)},` : "Bonjour,";
  const html = `<div style="margin:0;padding:32px 16px;background:#111;color:#fff;font-family:Arial,Helvetica,sans-serif"><main style="max-width:560px;margin:auto;background:#181715;border:1px solid #c8a644;border-radius:20px;overflow:hidden"><header style="padding:24px;text-align:center;background:#090909"><img src="https://onvousramene.com/assets/ovrclub_logo_entreprise-dark.png" alt="OVR Club" width="180" style="width:180px;max-width:70%;height:auto"></header><section style="padding:28px"><p style="color:#edcc72;font-weight:bold">Vérification de votre identité professionnelle</p><p>${greeting}</p><p>Pour confirmer la demande de suppression de votre compte OVR Club, saisissez ce code dans la fenêtre de suppression de votre espace :</p><p style="margin:24px auto;padding:18px;border:1px dashed #edcc72;border-radius:14px;text-align:center;font:bold 32px monospace;letter-spacing:7px;color:#edcc72">${code}</p><p>Ce code sert uniquement à confirmer la demande de suppression. Il ne vous connecte pas à votre compte. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.</p><p>L’équipe OVR Club – On Vous Ramène</p></section></main></div>`;
  const text = `${firstName ? `Bonjour ${firstName},` : "Bonjour,"}\n\nPour confirmer la demande de suppression de votre compte OVR Club, saisissez ce code dans la fenêtre de suppression de votre espace :\n\n${code}\n\nCe code sert uniquement à confirmer la demande de suppression. Il ne vous connecte pas à votre compte. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.\n\nL’équipe OVR Club – On Vous Ramène`;
  const result = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `ovrclub-delete-code/${crypto.randomUUID()}` },
    body: JSON.stringify({ from: clubSender(sender), to: [email], subject: "OVR Club — code de vérification pour supprimer votre compte", html, text }),
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok) {
    const details = await result.json().catch(() => ({}));
    console.error("OVR Club deletion email rejected", result.status, String(details?.name || "provider_error"));
    throw new Error("resend_delivery_failed");
  }
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") return reply({}, 204, origin);
  if (request.method !== "POST") return reply({ error: "Méthode non autorisée." }, 405, origin);
  if (origin && !allowedOrigins.has(origin)) return reply({ error: "Origine non autorisée." }, 403, origin);
  const token = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return reply({ error: "Votre session a expiré. Reconnectez-vous." }, 401, origin);

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return reply({ error: "Requête invalide." }, 400, origin); }
  const action = body.action === "request_code" ? "request_code" : "delete";
  const confirmation = typeof body.confirmation === "string" ? body.confirmation.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const comment = typeof body.comment === "string" ? body.comment.trim().slice(0, 1000) : "";
  const code = typeof body.identityCode === "string" ? body.identityCode.replace(/\D/g, "") : "";
  if (action === "delete" && confirmation !== "SUPPRIMER") return reply({ error: "Saisissez SUPPRIMER pour confirmer." }, 400, origin);
  if (action === "delete" && !allowedReasons.has(reason)) return reply({ error: "Choisissez un motif de suppression." }, 400, origin);
  if (action === "delete" && !/^\d{8}$/.test(code)) return reply({ error: "Saisissez les 8 chiffres du code de vérification reçu par e-mail." }, 400, origin);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return reply({ error: "La suppression sécurisée est temporairement indisponible. Contactez OVR." }, 503, origin);

  try {
    const auth = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: userData, error: authError } = await auth.auth.getUser(token);
    if (authError || !userData.user?.email) return reply({ error: "Votre session n’est plus valide. Reconnectez-vous." }, 401, origin);
    const user = userData.user;
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const [{ data: role, error: roleError }, { data: mfa }] = await Promise.all([
      admin.from("user_roles").select("role").eq("user_id", user.id).maybeSingle(),
      admin.from("professional_security_settings").select("mfa_required").eq("user_id", user.id).maybeSingle(),
    ]);
    if (roleError || role?.role !== "professional") return reply({ error: "Cette action est réservée à un compte OVR Club." }, 403, origin);
    if (mfa?.mfa_required && tokenAal(token) !== "aal2") return reply({ error: "Validez d’abord votre double authentification." }, 403, origin);
    const { data: adminUser, error: adminUserError } = await admin.auth.admin.getUserById(user.id);
    if (adminUserError || !adminUser.user) return reply({ error: "Le compte n’a pas pu être vérifié. Réessayez." }, 503, origin);
    const appMetadata = adminUser.user.app_metadata || {};
    const stored = appMetadata[codeKey] as Record<string, unknown> | undefined;

    if (action === "request_code") {
      if (Date.now() - Number(stored?.sentAt || 0) < 60_000) return reply({ error: "Un code vient déjà d’être envoyé. Attendez une minute avant d’en demander un autre." }, 429, origin);
      const random = new Uint32Array(1);
      crypto.getRandomValues(random);
      const verificationCode = String(random[0] % 100_000_000).padStart(8, "0");
      const hmac = await digest(serviceKey, user.id, user.email, verificationCode);
      const next = { ...appMetadata, [codeKey]: { digest: hmac, sentAt: Date.now(), expiresAt: Date.now() + 10 * 60_000, attempts: 0, consumed: false } };
      const { error: saveError } = await admin.auth.admin.updateUserById(user.id, { app_metadata: next });
      if (saveError) return reply({ error: "Le code n’a pas pu être préparé. Réessayez." }, 503, origin);
      const sender = Deno.env.get("RESEND_FROM_EMAIL")?.trim();
      if (!sender || !Deno.env.get("RESEND_API_KEY")) return reply({ error: "L’envoi du code est temporairement indisponible. Contactez OVR." }, 503, origin);
      try { await sendCode(user.email, String(user.user_metadata?.first_name || user.user_metadata?.given_name || "").slice(0, 100), verificationCode, sender); }
      catch {
        const { [codeKey]: _discard, ...withoutCode } = next;
        await admin.auth.admin.updateUserById(user.id, { app_metadata: withoutCode });
        return reply({ error: "L’e-mail du code n’a pas pu être envoyé. Réessayez dans quelques instants." }, 502, origin);
      }
      return reply({ sent: true }, 200, origin);
    }

    if (!stored || stored.consumed === true) return reply({ error: "Demandez un nouveau code de vérification avant de supprimer votre compte." }, 400, origin);
    if (Number(stored.expiresAt || 0) < Date.now()) return reply({ error: "Le code a expiré. Demandez-en un nouveau." }, 400, origin);
    const attempts = Number(stored.attempts || 0);
    if (attempts >= 5) return reply({ error: "Trop de tentatives. Demandez un nouveau code." }, 429, origin);
    const updatedMetadata = { ...appMetadata, [codeKey]: { ...stored, attempts: attempts + 1 } };
    const { error: attemptError } = await admin.auth.admin.updateUserById(user.id, { app_metadata: updatedMetadata });
    if (attemptError) return reply({ error: "La vérification est temporairement indisponible. Réessayez." }, 503, origin);
    if (typeof stored.digest !== "string" || !equal(stored.digest, await digest(serviceKey, user.id, user.email, code))) return reply({ error: "Le code de vérification est incorrect. Vérifiez le dernier e-mail reçu." }, 401, origin);

    const { error: deletionError } = await admin.rpc("delete_ovr_professional_account", { target_user_id: user.id });
    if (deletionError) {
      if (deletionError.code === "P0002") return reply({ error: "Ce compte OVR Club n’a pas pu être trouvé. Contactez OVR." }, 403, origin);
      if (deletionError.code === "23503") return reply({ error: "Des demandes professionnelles ou un dossier administratif sont rattachés à ce compte. Contactez OVR afin de préserver leur suivi et organiser la suppression." }, 409, origin);
      console.error("OVR Club account deletion RPC failed", String(deletionError.code || "unknown"));
      return reply({ error: "La suppression n’a pas abouti. Vos données n’ont pas été supprimées. Réessayez ou contactez OVR." }, 500, origin);
    }

    const sender = Deno.env.get("RESEND_FROM_EMAIL")?.trim();
    const resendKey = Deno.env.get("RESEND_API_KEY");
    let confirmationEmailSent = false;
    let adminNoticeSent = false;
    if (sender && resendKey) {
      const html = `<div style="font-family:Arial,sans-serif;background:#111;color:#fff;padding:32px"><main style="max-width:560px;margin:auto"><img src="https://onvousramene.com/assets/ovrclub_logo_entreprise-dark.png" alt="OVR Club" width="180"><h1 style="color:#edcc72">Confirmation de suppression</h1><p>Votre compte OVR Club et les données personnelles supprimables associées ont été supprimés.</p><p>Pour toute question, contactez <a style="color:#edcc72" href="mailto:contact@onvousramene.fr">contact@onvousramene.fr</a>.</p><p>L’équipe OVR Club – On Vous Ramène</p></main></div>`;
      const labels: Record<string, string> = { not_using: "N’utilise plus OVR Club", privacy: "Demande de suppression des données personnelles", other: "Autre motif", no_answer: "Ne préfère pas répondre" };
      try {
        const sent = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json", "Idempotency-Key": `ovrclub-account-deleted/${user.id}/${user.email}` }, body: JSON.stringify({ from: clubSender(sender), to: [user.email], subject: "Confirmation de suppression de votre compte OVR Club", html }), signal: AbortSignal.timeout(10000) });
        confirmationEmailSent = sent.ok;
      } catch { confirmationEmailSent = false; }
      try {
        const adminHtml = `<div style="font-family:Arial,sans-serif"><h2>Suppression d’un compte OVR Club</h2><p>E-mail : ${escapeHtml(user.email)}</p><p>Motif : ${escapeHtml(labels[reason] || reason)}</p><p>Commentaire : ${escapeHtml(comment || "Aucun")}</p></div>`;
        const sent = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json", "Idempotency-Key": `ovrclub-deletion-admin/${user.id}/contact` }, body: JSON.stringify({ from: clubSender(sender), to: ["contact@onvousramene.fr"], subject: "Suppression d’un compte OVR Club", html: adminHtml }), signal: AbortSignal.timeout(10000) });
        adminNoticeSent = sent.ok;
      } catch { adminNoticeSent = false; }
    }
    return reply({ deleted: true, confirmationEmailSent, adminNoticeSent }, 200, origin);
  } catch (error) {
    console.error("OVR Club account deletion failed", error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 400) : "unknown");
    return reply({ error: "Une erreur empêche la suppression pour le moment. Réessayez ou contactez OVR." }, 500, origin);
  }
});
