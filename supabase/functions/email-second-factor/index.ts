const encoder = new TextEncoder();
const ALLOWED_ORIGINS = new Set(["https://onvousramene.com", "https://www.onvousramene.com", "https://admin.onvousramene.com"]);

function response(origin: string, body: unknown, status = 200) {
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://onvousramene.com",
    "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
    "vary": "Origin",
  }});
}
function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function decodeClaims(jwt: string) {
  const payload = jwt.split(".")[1];
  if (!payload) throw new Error("invalid_token");
  const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
}
function makeCode() { return String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0"); }
async function hashCode(code: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(code)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function rest(path: string, key: string, init: RequestInit = {}) {
  const base = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
  if (!base) throw new Error("configuration_error");
  const result = await fetch(`${base}/rest/v1/${path}`, { ...init, headers: {
    apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json", prefer: "return=representation", ...(init.headers || {}),
  }});
  if (!result.ok) {
    // Keep diagnostics in Supabase logs without exposing account data or secrets.
    const details = (await result.text()).replace(/\s+/g, " ").slice(0, 240);
    console.error("Email MFA database request failed", { path: path.split("?")[0], status: result.status, details });
    throw new Error("database_operation_failed");
  }
  return result.status === 204 ? [] : await result.json();
}
function sender(space: string) {
  const specific = Deno.env.get(`RESEND_FROM_${space.toUpperCase()}`)?.trim();
  if (specific) return specific;
  const common = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "";
  const address = common.match(/<([^>]+)>/)?.[1] || common;
  return address ? `${space === "professional" ? "OVR Club" : "OVR Admin"} <${address}>` : "";
}
function escapeHtml(value: string) { return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]); }

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") || "";
  if (request.method === "OPTIONS") return response(origin, {}, 204);
  if (request.method !== "POST" || !ALLOWED_ORIGINS.has(origin)) return response(origin, { error: "Requête non autorisée." }, 403);
  try {
    const bearer = request.headers.get("authorization") || "";
    const token = bearer.replace(/^Bearer\s+/i, "");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const resendKey = Deno.env.get("RESEND_API_KEY") || "";
    if (!token || !serviceKey || !resendKey) return response(origin, { error: "Service indisponible." }, 503);
    const claims = decodeClaims(token);
    const userId = String(claims.sub || "");
    const sessionId = String(claims.session_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(userId) || !/^[0-9a-f-]{36}$/i.test(sessionId)) return response(origin, { error: "Session invalide." }, 401);
    const base = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
    const auth = await fetch(`${base}/auth/v1/user`, { headers: { apikey: serviceKey, authorization: `Bearer ${token}` } });
    if (!auth.ok) return response(origin, { error: "Session invalide." }, 401);
    const user = await auth.json();
    const rows = await rest(`user_roles?select=role&user_id=eq.${encodeURIComponent(userId)}&limit=1`, serviceKey);
    const role = String(rows?.[0]?.role || "");
    const isAdmin = role === "admin" && String(user.email || "").toLowerCase() === "contact@onvousramene.fr" && origin === "https://admin.onvousramene.com";
    const isProfessional = role === "professional" && origin !== "https://admin.onvousramene.com";
    if (!isAdmin && !isProfessional) return response(origin, { error: "Accès refusé." }, 403);
    const email = String(user.email || "");
    if (!email || user.email_confirmed_at == null) return response(origin, { error: "Adresse e-mail non confirmée." }, 403);
    const body = await request.json().catch(() => ({}));
    const action = body?.action;
    const sessionFilter = `session_id=eq.${sessionId}&user_id=eq.${userId}&limit=1`;
    const currentRows = await rest(`email_mfa_sessions?select=session_id,sent_at,expires_at,attempts,verified_until&${sessionFilter}`, serviceKey);
    const current = currentRows?.[0];
    if (action === "status") return response(origin, { verified: Boolean(current?.verified_until && Date.parse(current.verified_until) > Date.now()) });
    if (action === "send") {
      if (current?.verified_until && Date.parse(current.verified_until) > Date.now()) return response(origin, { verified: true });
      const code = makeCode();
      const codeHash = await hashCode(code, serviceKey);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 10 * 60_000);
      const issued = await fetch(`${base}/rest/v1/rpc/issue_ovr_email_mfa`, { method: "POST", headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" }, body: JSON.stringify({ requested_session_id: sessionId, requested_user_id: userId, requested_code_hash: codeHash, requested_expires_at: expiresAt.toISOString() }) });
      if (!issued.ok) throw new Error("challenge_write_failed");
      if (!(await issued.json())) return response(origin, { error: "Un code vient déjà d’être envoyé ou cette session est déjà vérifiée." }, 429);
      const brand = isAdmin ? { name: "OVR Admin", accent: "#3bbbd0", logo: "https://onvousramene.com/assets/logo-ovr-transparent.png" } : { name: "OVR Club", accent: "#e5bf54", logo: "https://onvousramene.com/assets/ovrclub_logo_entreprise-dark.png" };
      const from = sender(isAdmin ? "admin" : "professional");
      if (!from) return response(origin, { error: "Envoi temporairement indisponible." }, 503);
      const firstName = String(user.user_metadata?.first_name || user.user_metadata?.given_name || "").trim();
      const greeting = firstName ? `Bonjour ${escapeHtml(firstName)},` : "Bonjour,";
      const title = "Votre code de sécurité";
      const message = "Saisissez ce code à six chiffres dans votre espace pour confirmer cette connexion. Il expire dans 10 minutes.";
      const html = `<!doctype html><html lang="fr"><body style="margin:0;padding:24px;background:#f4f1e8;font-family:Arial,sans-serif;color:#171511"><main style="max-width:560px;margin:auto;padding:28px;background:#11100d;color:#fffaf0;border-radius:18px"><img src="${brand.logo}" alt="${brand.name}" width="180" style="display:block;max-width:70%;height:auto;margin:0 auto 24px"><p style="color:${brand.accent};font-weight:bold">${brand.name}</p><h1>${title}</h1><p>${greeting}</p><p>${message}</p><p style="margin:28px auto;padding:18px;max-width:250px;border:1px dashed ${brand.accent};border-radius:12px;text-align:center;font:bold 34px monospace;letter-spacing:8px">${code}</p><p style="font-size:13px">Si vous n’êtes pas à l’origine de cette connexion, modifiez votre mot de passe et contactez OVR.</p><p>L’équipe ${brand.name} — On Vous Ramène</p></main></body></html>`;
      const sent = await fetch("https://api.resend.com/emails", { method: "POST", headers: { authorization: `Bearer ${resendKey}`, "content-type": "application/json", "idempotency-key": `ovr-email-mfa/${sessionId}/${Math.floor(now.getTime()/60_000)}` }, body: JSON.stringify({ from, to: [email], subject: `${brand.name} — ${title}`, html, text: `${title}\n\n${greeting}\n\n${message}\n\nVotre code : ${code}\n\nL’équipe ${brand.name} — On Vous Ramène` }) });
      if (!sent.ok) { console.error("Resend rejected an email MFA message", sent.status); return response(origin, { error: "Le code n’a pas pu être envoyé. Réessayez dans quelques instants." }, 502); }
      return response(origin, { sent: true, expires_in: 600 });
    }
    if (action === "verify") {
      const code = String(body?.code || "");
      if (!/^\d{6}$/.test(code) || !current) return response(origin, { error: "Code invalide ou expiré. Demandez un nouveau code." }, 400);
      const provided = await hashCode(code, serviceKey);
      const verifyResponse = await fetch(`${base}/rest/v1/rpc/verify_ovr_email_mfa`, { method: "POST", headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" }, body: JSON.stringify({ requested_session_id: sessionId, requested_user_id: userId, requested_code_hash: provided }) });
      if (!verifyResponse.ok) throw new Error("challenge_verify_failed");
      const result = await verifyResponse.json();
      if (result === "verified") return response(origin, { verified: true });
      return response(origin, { error: result === "locked" ? "Trop de tentatives. Demandez un nouveau code après une minute." : result === "expired" ? "Ce code a expiré. Demandez un nouveau code." : "Code incorrect. Vérifiez les six chiffres et réessayez." }, 400);
    }
    return response(origin, { error: "Demande invalide." }, 400);
  } catch (error) {
    console.error("Email second-factor request failed", error instanceof Error ? error.message : "unexpected_error");
    return response(origin, { error: "La vérification de sécurité est temporairement indisponible." }, 502);
  }
});
