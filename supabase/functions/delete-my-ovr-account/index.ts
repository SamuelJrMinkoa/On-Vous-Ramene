import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://onvousramene.com", "https://www.onvousramene.com"]);
const allowedReasons = new Set(["not_using", "price", "coverage", "technical", "unsatisfied", "privacy", "other", "no_answer"]);
const deletionMetadataKey = "ovr_account_deletion_code";

function response(body: unknown, status: number, origin: string | null) {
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
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char] || char));
}

async function codeDigest(serviceKey: string, userId: string, email: string, code: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(serviceKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${userId}:${email.toLowerCase()}:${code}`)));
  return [...signature].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function safeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return mismatch === 0;
}

async function sendDeletionCode(email: string, firstName: string, code: string, sender: string) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) throw new Error("resend_not_configured");
  const greeting = firstName ? `Bonjour ${escapeHtml(firstName)},` : "Bonjour,";
  const html = `<div style="margin:0;padding:32px 16px;background:#f6f2ff;font-family:Arial,Helvetica,sans-serif;color:#24113c"><main style="max-width:560px;margin:auto;background:#fff;border:1px solid #e6dcf6;border-radius:20px;overflow:hidden"><header style="padding:24px;text-align:center;background:#351078"><img src="https://onvousramene.com/assets/myovr_logo_grandpublic.png" alt="myOVR" width="170" style="width:170px;max-width:70%;height:auto"></header><section style="padding:28px"><p style="color:#6424d8;font-weight:bold">Vérification de votre identité</p><p>${greeting}</p><p>Pour confirmer la suppression de votre compte myOVR, saisissez ce code dans la fenêtre de suppression de votre espace :</p><p style="margin:24px auto;padding:18px;border:1px dashed #21cbe0;border-radius:14px;text-align:center;font:bold 32px monospace;letter-spacing:7px">${code}</p><p>Ce code sert uniquement à confirmer la demande de suppression. Il ne vous connecte pas à votre espace. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.</p><p>L’équipe myOVR</p></section></main></div>`;
  const text = `${firstName ? `Bonjour ${firstName},` : "Bonjour,"}\n\nPour confirmer la suppression de votre compte myOVR, saisissez ce code dans la fenêtre de suppression de votre espace :\n\n${code}\n\nCe code sert uniquement à confirmer la demande de suppression. Il ne vous connecte pas à votre espace. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.\n\nL’équipe myOVR`;
  const sent = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `myovr-delete-code/${crypto.randomUUID()}` },
    body: JSON.stringify({ from: sender, to: [email], subject: "myOVR — votre code de vérification pour supprimer votre compte", html, text }),
    signal: AbortSignal.timeout(10000),
  });
  if (!sent.ok) {
    const details = await sent.json().catch(() => ({}));
    console.error("My OVR deletion code email rejected by Resend", sent.status, String(details?.name || "provider_error"));
    throw new Error("resend_delivery_failed");
  }
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") return response({}, 204, origin);
  if (request.method !== "POST") return response({ error: "Méthode non autorisée." }, 405, origin);
  if (origin && !allowedOrigins.has(origin)) return response({ error: "Origine non autorisée." }, 403, origin);

  const token = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return response({ error: "Votre session a expiré. Reconnectez-vous." }, 401, origin);

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return response({ error: "Requête invalide." }, 400, origin); }
  const action = body.action === "request_code" ? "request_code" : "delete";
  const confirmation = typeof body.confirmation === "string" ? body.confirmation.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const comment = typeof body.comment === "string" ? body.comment.trim().slice(0, 1000) : "";
  const code = typeof body.identityCode === "string" ? body.identityCode.replace(/\D/g, "") : "";
  if (action === "delete" && confirmation !== "SUPPRIMER") return response({ error: "Confirmez la suppression dans votre espace." }, 400, origin);
  if (action === "delete" && !allowedReasons.has(reason)) return response({ error: "Choisissez un motif de suppression." }, 400, origin);
  if (action === "delete" && !/^\d{8}$/.test(code)) return response({ error: "Saisissez les 8 chiffres du code de vérification reçu par e-mail." }, 400, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    console.error("My OVR account deletion is missing its server configuration.");
    return response({ error: "La suppression sécurisée est temporairement indisponible. Contactez OVR." }, 503, origin);
  }

  try {
    const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: userData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !userData.user) return response({ error: "Votre session n’est plus valide. Reconnectez-vous." }, 401, origin);
    const user = userData.user;
    if (!user.email) return response({ error: "Aucune adresse e-mail vérifiable n’est associée au compte." }, 400, origin);

    const adminClient = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: role, error: roleError } = await adminClient.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
    if (roleError) {
      console.error("My OVR account deletion role lookup failed", String(roleError.code || "unknown"));
      return response({ error: "Impossible de vérifier les droits de ce compte pour le moment. Réessayez ultérieurement ou contactez OVR." }, 503, origin);
    }
    if (role?.role !== "customer") return response({ error: "Cette action est réservée au compte client myOVR." }, 403, origin);

    const { data: adminUserData, error: adminUserError } = await adminClient.auth.admin.getUserById(user.id);
    if (adminUserError || !adminUserData.user) return response({ error: "Le compte n’a pas pu être vérifié. Réessayez." }, 503, origin);
    const appMetadata = adminUserData.user.app_metadata || {};
    const storedCode = appMetadata[deletionMetadataKey] as Record<string, unknown> | undefined;

    if (action === "request_code") {
      const lastSentAt = Number(storedCode?.sentAt || 0);
      if (Date.now() - lastSentAt < 60_000) return response({ error: "Un code vient déjà d’être envoyé. Attendez une minute avant d’en demander un autre." }, 429, origin);
      const random = new Uint32Array(1);
      crypto.getRandomValues(random);
      const newCode = String(random[0] % 100_000_000).padStart(8, "0");
      const digest = await codeDigest(serviceKey, user.id, user.email, newCode);
      const nextMetadata = { ...appMetadata, [deletionMetadataKey]: { digest, sentAt: Date.now(), expiresAt: Date.now() + 10 * 60_000, attempts: 0, consumed: false } };
      const { error: saveError } = await adminClient.auth.admin.updateUserById(user.id, { app_metadata: nextMetadata });
      if (saveError) {
        console.error("My OVR deletion code could not be stored", String(saveError.status || "unknown"));
        return response({ error: "Le code n’a pas pu être préparé. Réessayez." }, 503, origin);
      }
      const sender = Deno.env.get("RESEND_FROM_EMAIL")?.trim();
      if (!sender || !Deno.env.get("RESEND_API_KEY")) return response({ error: "L’envoi du code est temporairement indisponible. Contactez OVR." }, 503, origin);
      try {
        await sendDeletionCode(user.email, String(user.user_metadata?.first_name || user.user_metadata?.given_name || "").slice(0, 100), newCode, sender);
      } catch {
        const { [deletionMetadataKey]: _discard, ...metadataWithoutCode } = nextMetadata;
        await adminClient.auth.admin.updateUserById(user.id, { app_metadata: metadataWithoutCode });
        return response({ error: "L’e-mail du code n’a pas pu être envoyé. Réessayez dans quelques instants." }, 502, origin);
      }
      return response({ sent: true }, 200, origin);
    }

    if (!storedCode || storedCode.consumed === true) return response({ error: "Demandez un nouveau code de vérification avant de supprimer votre compte." }, 400, origin);
    if (Number(storedCode.expiresAt || 0) < Date.now()) return response({ error: "Le code a expiré. Demandez-en un nouveau." }, 400, origin);
    const attempts = Number(storedCode.attempts || 0);
    if (attempts >= 5) return response({ error: "Trop de tentatives. Demandez un nouveau code de vérification." }, 429, origin);
    const nextMetadata = { ...appMetadata, [deletionMetadataKey]: { ...storedCode, attempts: attempts + 1 } };
    const { error: attemptsError } = await adminClient.auth.admin.updateUserById(user.id, { app_metadata: nextMetadata });
    if (attemptsError) return response({ error: "La vérification du code est temporairement indisponible. Réessayez." }, 503, origin);
    const submittedDigest = await codeDigest(serviceKey, user.id, user.email, code);
    if (typeof storedCode.digest !== "string" || !safeEqual(storedCode.digest, submittedDigest)) return response({ error: "Le code de vérification est incorrect. Vérifiez le dernier e-mail reçu." }, 401, origin);

    const consumedMetadata = { ...appMetadata, [deletionMetadataKey]: { ...storedCode, attempts: attempts + 1, consumed: true } };
    const { error: consumeError } = await adminClient.auth.admin.updateUserById(user.id, { app_metadata: consumedMetadata });
    if (consumeError) return response({ error: "Le code n’a pas pu être validé. Demandez-en un nouveau et réessayez." }, 503, origin);

    const { data: profile } = await adminClient.from("profiles").select("avatar_path").eq("id", user.id).maybeSingle();
    const { error: deleteError } = await adminClient.rpc("delete_ovr_customer_account", { target_user_id: user.id });
    if (deleteError) {
      if (deleteError.code === "23503") return response({ error: "Ce compte est lié à des données professionnelles ou administratives qui nécessitent une vérification par OVR. Contactez l’assistance." }, 409, origin);
      console.error("My OVR account deletion RPC failed", String(deleteError.code || "unknown"));
      return response({ error: "La suppression n’a pas abouti. Vos données n’ont pas été supprimées. Demandez un nouveau code et réessayez." }, 500, origin);
    }

    if (typeof profile?.avatar_path === "string" && profile.avatar_path.startsWith(`${user.id}/`)) {
      try { await adminClient.storage.from("my-ovr-avatars").remove([profile.avatar_path]); }
      catch { console.error("An orphaned private OVR avatar requires cleanup."); }
    }
    const reasonLabels: Record<string, string> = { not_using: "Je n’utilise plus le service", price: "Tarifs trop élevés", coverage: "Zone non couverte", technical: "Problème technique", unsatisfied: "Insatisfaction", privacy: "Préoccupation liée aux données", other: "Autre raison", no_answer: "Ne préfère pas répondre" };
    const escape = (value: string) => escapeHtml(value);
    const confirmationHtml = `<div style="font-family:Arial,sans-serif;color:#24113d"><div style="background:#351078;padding:24px;color:#fff;text-align:center"><strong style="font-size:24px">myOVR</strong></div><main style="padding:28px"><h1 style="color:#351078">Confirmation de suppression</h1><p>Votre compte myOVR et les données personnelles supprimables associées ont été supprimés.</p><p>Si vous n’êtes pas à l’origine de cette action, contactez <a href="mailto:contact@onvousramene.fr">contact@onvousramene.fr</a>.</p></main></div>`;
    const adminHtml = `<p>Suppression d’un compte myOVR</p><p>E-mail : ${escape(user.email)}</p><p>Motif : ${escape(reasonLabels[reason] || reason)}</p><p>Commentaire : ${escape(comment || "Aucun")}</p>`;
    const resendKey = Deno.env.get("RESEND_API_KEY");
    const sender = Deno.env.get("RESEND_FROM_EMAIL");
    let confirmationEmailSent = false;
    let adminNoticeSent = false;
    if (resendKey && sender) {
      const sendNotice = async (to: string, subject: string, html: string) => {
        try {
          const sent = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json", "Idempotency-Key": `myovr-account-deleted/${user.id}/${to}` }, body: JSON.stringify({ from: sender, to: [to], subject, html }) });
          return sent.ok;
        } catch { return false; }
      };
      confirmationEmailSent = await sendNotice(user.email, "Confirmation de suppression de votre compte myOVR", confirmationHtml);
      adminNoticeSent = await sendNotice("contact@onvousramene.fr", "Suppression d’un compte myOVR", adminHtml);
    }
    return response({ deleted: true, confirmationEmailSent, adminNoticeSent }, 200, origin);
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : (() => { try { return JSON.stringify(error); } catch { return String(error); } })();
    console.error("My OVR account deletion failed", detail.slice(0, 500));
    return response({ error: "Une erreur technique empêche la suppression pour le moment. Réessayez ou contactez OVR." }, 500, origin);
  }
});
