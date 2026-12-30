import { Webhook } from "https://esm.sh/standardwebhooks@1.0.0";
import { renderAuthEmail, resolveRedirect, resolveSpace } from "./templates.js";

const MAX_BODY_BYTES = 20 * 1024;
const ADMIN_ORIGIN = "https://admin.onvousramene.com";
const ALLOWED_ACTIONS = new Set([
  "signup", "invite", "recovery", "magiclink", "email_change", "reauthentication",
  "password_changed_notification", "email_changed_notification", "phone_changed_notification",
  "identity_linked_notification", "identity_unlinked_notification",
  "mfa_factor_enrolled_notification", "mfa_factor_unenrolled_notification",
]);

function reply(body: unknown, status: number) {
  // Supabase Auth unmarshals every successful hook response as JSON. An empty
  // body with a JSON Content-Type can still fail with "Error unmarshaling JSON
  // output", so return a valid empty JSON object for successful deliveries.
  return new Response(JSON.stringify(body ?? {}), {
    status,
    // Supabase Auth requires a Content-Type header even for an empty success response.
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function configuredSender(space: string) {
  const specific = Deno.env.get(`RESEND_FROM_${space.toUpperCase()}`)?.trim();
  if (specific) return specific;
  const common = Deno.env.get("RESEND_FROM_EMAIL")?.trim();
  if (!common) return "";
  const email = common.match(/<([^>]+)>/)?.[1] || common;
  const name = space === "customer" ? "myOVR" : space === "professional" ? "OVR Club" : space === "driver" ? "OVR Chauffeurs" : "OVR Admin";
  return `${name} <${email}>`;
}

async function trustedRole(userId: string): Promise<string> {
  const url = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) throw new Error("auth_role_lookup_unavailable");
  const query = new URL(`${url}/rest/v1/user_roles`);
  query.searchParams.set("select", "role");
  query.searchParams.set("user_id", `eq.${userId}`);
  query.searchParams.set("limit", "1");
  const response = await fetch(query, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("auth_role_lookup_failed");
  const rows = await response.json();
  return Array.isArray(rows) && rows[0] ? String(rows[0].role || "") : "";
}

function validEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function confirmationUrl(projectRef: string, tokenHash: string, action: string, redirect: string) {
  if (!tokenHash) return "";
  const url = new URL(`https://${projectRef}.supabase.co/auth/v1/verify`);
  url.searchParams.set("token", tokenHash);
  url.searchParams.set("type", action);
  url.searchParams.set("redirect_to", redirect);
  return url.href;
}

async function sendEmail({ from, to, subject, html, text, key }: { from: string; to: string; subject: string; html: string; text: string; key: string }) {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) throw new Error("resend_not_configured");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": key.slice(0, 256) },
    body: JSON.stringify({ from, to: [to], subject, html, text }),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Resend rejected an Auth email", response.status, String(result?.name || result?.statusCode || "provider_error"));
    throw new Error("resend_delivery_failed");
  }
  return String(result?.id || "accepted");
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return reply({ error: "Méthode non autorisée." }, 405);
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) return reply({ error: "Requête trop volumineuse." }, 413);

  const secret = Deno.env.get("SEND_EMAIL_HOOK_SECRET") || "";
  const resendKey = Deno.env.get("RESEND_API_KEY") || "";
  if (!secret || !resendKey) return reply({ error: "Le service de messagerie n’est pas configuré." }, 503);

  let event: any;
  try {
    const signingSecret = secret.replace(/^v1,whsec_/, "");
    const hook = new Webhook(signingSecret);
    event = hook.verify(rawBody, Object.fromEntries(request.headers.entries()));
  } catch {
    return reply({ error: "Signature de webhook invalide ou expirée." }, 401);
  }

  try {
    const user = event?.user;
    const emailData = event?.email_data;
    if (!user?.id || !emailData || !validEmail(user.email)) return reply({ error: "Données d’authentification incomplètes." }, 400);
    const action = String(emailData.email_action_type || "");
    if (!ALLOWED_ACTIONS.has(action)) return reply({ error: "Type d’e-mail d’authentification non pris en charge." }, 400);

    const metadata = user.user_metadata || {};
    const requestedRedirect = String(emailData.redirect_to || "");
    let accountDeletionCodeOnly = false;
    try {
      const redirectUrl = new URL(requestedRedirect);
      accountDeletionCodeOnly = action === "magiclink"
        && ["https://onvousramene.com", "https://www.onvousramene.com"].includes(redirectUrl.origin)
        && redirectUrl.pathname === "/espace-personnel.html"
        && redirectUrl.searchParams.get("account-delete-verification") === "1";
    } catch { /* An invalid redirect is handled by the normal redirect resolver. */ }
    const isAdminRedirect = (() => {
      try { return new URL(requestedRedirect).origin === ADMIN_ORIGIN; } catch { return false; }
    })();
    // The password-reset page is served by the public domain while the reset
    // session is established. For the one designated admin address and the
    // exact admin reset URL, use the admin template without an unnecessary
    // service-role lookup. This only selects email branding/redirects; the
    // portal still verifies the database role and AAL2 before showing data.
    const isAdminRecoveryRequest = (() => {
      try {
        const url = new URL(requestedRedirect);
        return String(user.email).toLowerCase() === "contact@onvousramene.fr"
          && url.origin === "https://onvousramene.com"
          && url.pathname === "/reinitialiser-mot-de-passe.html"
          && url.searchParams.get("space") === "admin";
      } catch { return false; }
    })();
    // Public account_type metadata selects only the email's visual identity. It
    // never grants access. Avoid a needless role-table lookup for normal signup
    // and recovery, since Auth may invoke this hook before profile rows exist.
    // Other admin-branded messages still require a server-verified role.
    let space = isAdminRecoveryRequest ? "admin" : isAdminRedirect ? null : resolveSpace(metadata, "", requestedRedirect, action);
    if (!isAdminRecoveryRequest && (isAdminRedirect || !space)) {
      const role = await trustedRole(String(user.id));
      if (role === "admin") space = "admin";
      else if (!space) space = resolveSpace(metadata, role, requestedRedirect, action);
    }
    if (!space) {
      console.error("Auth email rejected because account space could not be resolved");
      return reply({ error: "Espace du compte non déterminé." }, 422);
    }
    const redirect = resolveRedirect(space, action, requestedRedirect);
    const projectRef = new URL(Deno.env.get("SUPABASE_URL") || "").hostname.split(".")[0];
    const firstName = String(user.user_metadata?.first_name || user.user_metadata?.given_name || "").slice(0, 100);
    const sender = configuredSender(space);
    if (!sender || !projectRef) return reply({ error: "Expéditeur ou URL Supabase manquant." }, 503);
    const eventId = request.headers.get("webhook-id") || crypto.randomUUID();

    const jobs: Array<{ to: string; token?: string; hash?: string; suffix: string }> = [];
    if (action === "email_change" && user.new_email && emailData.token_hash_new && emailData.token) {
      jobs.push({ to: String(user.email), token: String(emailData.token), hash: String(emailData.token_hash_new), suffix: "current" });
      const newTo = String(user.new_email);
      if (!validEmail(newTo)) return reply({ error: "Nouvelle adresse e-mail invalide." }, 400);
      jobs.push({ to: newTo, token: String(emailData.token_new || ""), hash: String(emailData.token_hash || ""), suffix: "new" });
    } else {
      const to = action === "email_change" && user.new_email ? String(user.new_email) : String(user.email);
      if (!validEmail(to)) return reply({ error: "Adresse e-mail invalide." }, 400);
      jobs.push({ to, token: String(emailData.token || emailData.token_new || ""), hash: String(emailData.token_hash || emailData.token_hash_new || ""), suffix: "main" });
    }

    for (const job of jobs) {
      const url = confirmationUrl(projectRef, job.hash || "", action, redirect);
      const rendered = renderAuthEmail({ space, action, firstName, email: user.email, newEmail: user.new_email, confirmationUrl: url, token: job.token || "", verificationOnly: accountDeletionCodeOnly });
      await sendEmail({ ...rendered, from: sender, to: job.to, key: `supabase-auth/${eventId}/${job.suffix}` });
    }
    return reply({}, 200);
  } catch (error) {
    console.error("Send Email Hook failed", error instanceof Error ? error.message : "unexpected_error");
    return reply({ error: "L’e-mail d’authentification n’a pas pu être envoyé." }, 502);
  }
});
