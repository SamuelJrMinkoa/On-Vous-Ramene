import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://onvousramene.com",
  "https://www.onvousramene.com",
]);

function response(body: unknown, status: number, origin: string | null) {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") return response({}, 204, origin);
  if (request.method !== "POST") return response({ error: "Méthode non autorisée." }, 405, origin);
  if (origin && !allowedOrigins.has(origin)) return response({ error: "Origine non autorisée." }, 403, origin);

  const authorization = request.headers.get("authorization") || "";
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return response({ error: "Votre session a expiré. Reconnectez-vous." }, 401, origin);

  let confirmation = "";
  let reason = "";
  let comment = "";
  try {
    const body = await request.json();
    confirmation = typeof body?.confirmation === "string" ? body.confirmation.trim() : "";
    reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    comment = typeof body?.comment === "string" ? body.comment.trim().slice(0, 1000) : "";
  } catch {
    return response({ error: "Requête invalide." }, 400, origin);
  }
  if (confirmation !== "SUPPRIMER") return response({ error: "Confirmez la suppression dans votre espace." }, 400, origin);
  const allowedReasons = new Set(["not_using", "price", "coverage", "technical", "unsatisfied", "privacy", "other", "no_answer"]);
  if (!allowedReasons.has(reason)) return response({ error: "Choisissez un motif de suppression." }, 400, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    console.error("My OVR account deletion is missing its server configuration.");
    return response({ error: "La suppression sécurisée est temporairement indisponible. Contactez OVR." }, 503, origin);
  }

  let stage = "session";
  try {
    const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    stage = "identity_verification";
    const { data: claimsData, error: claimsError } = await authClient.auth.getClaims(token);
    const claims = claimsData?.claims as Record<string, unknown> | undefined;
    const amr = Array.isArray(claims?.amr) ? claims.amr : [];
    const methods = amr.map((item) => typeof item === "string" ? item : (item && typeof item === "object" && "method" in item ? String((item as { method?: unknown }).method || "") : ""));
    const authTime = Number(claims?.auth_time ?? claims?.iat ?? 0);
    const recentlyVerifiedByEmail = methods.some((method) => method === "otp" || method === "magiclink")
      && authTime > 0
      && Math.floor(Date.now() / 1000) - authTime <= 600;
    if (claimsError || !claims?.sub || !recentlyVerifiedByEmail) {
      return response({ error: "Confirmez votre identité avec le code envoyé à votre adresse e-mail, puis réessayez." }, 401, origin);
    }
    stage = "session_check";
    const { data: userData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !userData.user) return response({ error: "Votre session n’est plus valide. Reconnectez-vous." }, 401, origin);
    if (claims.sub !== userData.user.id) return response({ error: "Votre session n’est plus valide. Reconnectez-vous." }, 401, origin);
    if (!userData.user.email) return response({ error: "Aucune adresse e-mail vérifiable n’est associée au compte." }, 400, origin);

    const adminClient = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    stage = "account_permission_check";
    const { data: role, error: roleError } = await adminClient
      .from("user_roles")
      .select("role")
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if (roleError) {
      console.error("My OVR account deletion role lookup failed", String((roleError as { code?: unknown }).code || "unknown"));
      return response({ error: "Impossible de vérifier les droits de ce compte pour le moment. Réessayez ultérieurement ou contactez OVR." }, 503, origin);
    }
    if (role?.role !== "customer") return response({ error: "Cette action est réservée au compte client My OVR." }, 403, origin);

    const { data: profile } = await adminClient.from("profiles").select("avatar_path").eq("id", userData.user.id).maybeSingle();
    const resendKey = Deno.env.get("RESEND_API_KEY");
    const sender = Deno.env.get("RESEND_FROM_EMAIL");
    stage = "account_deletion";
    const { error: deleteError } = await adminClient.rpc("delete_ovr_customer_account", { target_user_id: userData.user.id });
    if (deleteError) {
      if (deleteError.code === "23503") return response({ error: deleteError.message }, 409, origin);
      console.error("My OVR account deletion RPC failed", deleteError.code || "unknown");
      return response({ error: "Le compte n’a pas pu être supprimé. Contactez OVR pour obtenir de l’aide." }, 500, origin);
    }

    if (typeof profile?.avatar_path === "string" && profile.avatar_path.startsWith(`${userData.user.id}/`)) {
      try {
        const { error: avatarError } = await adminClient.storage.from("my-ovr-avatars").remove([profile.avatar_path]);
        if (avatarError) console.error("An orphaned private OVR avatar requires cleanup.");
      } catch {
        console.error("An orphaned private OVR avatar requires cleanup.");
      }
    }
    const reasonLabels: Record<string, string> = { not_using: "Je n’utilise plus le service", price: "Tarifs trop élevés", coverage: "Zone non couverte", technical: "Problème technique", unsatisfied: "Insatisfaction", privacy: "Préoccupation liée aux données", other: "Autre raison", no_answer: "Ne préfère pas répondre" };
    const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char] || char));
    const emailHtml = `<div style="font-family:Arial,sans-serif;color:#24113d"><div style="background:#351078;padding:24px;color:#fff;text-align:center"><strong style="font-size:24px">OVR</strong><div style="color:#35e7f2">On Vous Ramène</div></div><main style="padding:28px"><h1 style="color:#351078">Confirmation de suppression</h1><p>Votre compte My OVR et ses données personnelles ont été supprimés.</p><p>Si vous n’êtes pas à l’origine de cette demande, contactez <a href="mailto:contact@onvousramene.fr">contact@onvousramene.fr</a>.</p></main></div>`;
    const adminHtml = `<p>Suppression d’un compte My OVR</p><p>E-mail : ${escapeHtml(userData.user.email)}</p><p>Motif : ${escapeHtml(reasonLabels[reason] || reason)}</p><p>Commentaire : ${escapeHtml(comment || "Aucun")}</p>`;
    let confirmationEmailSent = false;
    let adminNoticeSent = false;
    if (resendKey && sender) {
      try {
        const sent = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: sender, to: [userData.user.email], subject: "Confirmation de suppression de votre compte My OVR", html: emailHtml }) });
        confirmationEmailSent = sent.ok;
      } catch {
        console.error("My OVR deletion confirmation email could not be delivered.");
      }
      try {
        const adminSent = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: sender, to: ["contact@onvousramene.fr"], subject: "Suppression d’un compte My OVR", html: adminHtml }) });
        adminNoticeSent = adminSent.ok;
      } catch {
        console.error("My OVR deletion notice could not be delivered to OVR.");
      }
    } else {
      console.error("My OVR deletion emails are missing their server configuration.");
    }
    return response({ deleted: true, confirmationEmailSent, adminNoticeSent }, 200, origin);
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : (() => {
      try { return JSON.stringify(error); } catch { return String(error); }
    })();
    console.error("My OVR account deletion failed at", stage, detail.slice(0, 500));
    const message = stage === "identity_verification"
      ? "Le code de vérification n’a pas pu être contrôlé. Demandez un nouveau code et réessayez."
      : stage === "session_check"
        ? "Votre session a expiré. Reconnectez-vous, puis demandez un nouveau code."
        : stage === "account_permission_check"
          ? "Impossible de vérifier les droits de ce compte pour le moment. Réessayez ultérieurement ou contactez OVR."
          : stage === "account_deletion"
            ? "La suppression n’a pas abouti. Vos données n’ont pas été confirmées comme supprimées. Réessayez ou contactez OVR."
            : "Une erreur technique empêche la suppression pour le moment. Réessayez ultérieurement ou contactez OVR.";
    return response({ error: message }, 500, origin);
  }
});
