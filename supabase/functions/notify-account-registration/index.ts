import webpush from "npm:web-push@3.6.7";

const jsonHeaders = { "Content-Type": "application/json" };
const maxBodyBytes = 64 * 1024;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

function constantTimeEqual(left: string, right: string) {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

function text(value: unknown, fallback = "Non renseigné") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  // The SQL dispatcher signs with the existing Vault booking secret. Prefer
  // that same value so legacy function secrets cannot shadow the dispatcher.
  const expectedSecret = Deno.env.get("OVR_BOOKING_WEBHOOK_SECRET") || "";
  const suppliedSecret = request.headers.get("x-ovr-webhook-secret") || "";
  if (!expectedSecret || !constantTimeEqual(suppliedSecret, expectedSecret)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const resendKey = Deno.env.get("RESEND_API_KEY");
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL");
  if (!resendKey || !fromEmail) {
    return jsonResponse({ error: "Email provider configuration is incomplete" }, 503);
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > maxBodyBytes) return jsonResponse({ error: "Request body too large" }, 413);

  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > maxBodyBytes) {
      return jsonResponse({ error: "Request body too large" }, 413);
    }

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Invalid JSON" }, 400);
    }

    const row = (body.record && typeof body.record === "object" ? body.record : body) as Record<string, unknown>;
    if (row.notification_type !== "account_registration") return jsonResponse({ ignored: true });
    if (row.account_type !== "customer" && row.account_type !== "professional") {
      return jsonResponse({ error: "Invalid account type" }, 400);
    }

    const payload = row.payload && typeof row.payload === "object"
      ? row.payload as Record<string, unknown>
      : {};
    const professional = row.account_type === "professional";
    const lines = [
      `Type de compte : ${professional ? "professionnel" : "particulier"}`,
      `Nom : ${[payload.first_name, payload.last_name].filter((part) => typeof part === "string" && part.trim()).join(" ") || "Non renseigné"}`,
      `Adresse e-mail : ${text(payload.email)}`,
      `Date d’inscription : ${text(payload.registered_at, text(row.created_at, new Date().toISOString()))}`,
      ...(professional ? [
        `Entreprise : ${text(payload.business_name)}`,
        `SIRET : ${text(payload.siret)}`,
        `Téléphone : ${text(payload.business_phone, text(payload.phone))}`,
        `Adresse professionnelle : ${text(payload.business_address)}`,
      ] : []),
    ];

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    let emailEnabled = true;
    let pushEnabled = true;
    if (supabaseUrl && serviceKey) {
      const settings = await fetch(`${supabaseUrl}/rest/v1/admin_notification_preferences?notification_key=eq.account_registration&select=email_enabled,push_enabled`, { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }, signal: AbortSignal.timeout(8000) });
      if (settings.ok) { const rows = await settings.json().catch(() => []); if (rows[0]) { emailEnabled = rows[0].email_enabled !== false; pushEnabled = rows[0].push_enabled !== false; } }
    }
    let emailSent = false;
    if (emailEnabled) {
    const emailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: fromEmail,
        to: ["contact@onvousramene.fr"],
        subject: `Nouvelle inscription OVR — ${professional ? "Professionnel" : "Particulier"}`,
        text: lines.join("\n"),
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!emailResponse.ok) {
      console.error("Resend rejected an OVR registration notification", emailResponse.status);
      return jsonResponse({ error: "Email delivery failed" }, 502);
    }
    emailSent = true;
    }

    let pushStatus: "sent" | "no_subscribers" | "not_configured" | "failed" | "disabled" = pushEnabled ? "not_configured" : "disabled";
    const vapidPublic = Deno.env.get("VAPID_PUBLIC_KEY");
    const vapidPrivate = Deno.env.get("VAPID_PRIVATE_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (pushEnabled && vapidPublic && vapidPrivate && supabaseUrl && serviceKey) {
      try {
        webpush.setVapidDetails(
          Deno.env.get("VAPID_SUBJECT") || "mailto:contact@onvousramene.fr",
          vapidPublic,
          vapidPrivate,
        );
        const adminsResponse = await fetch(`${supabaseUrl}/rest/v1/user_roles?role=eq.admin&select=user_id`, { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }, signal: AbortSignal.timeout(10000) });
        if (!adminsResponse.ok) throw new Error(`Admin query failed (${adminsResponse.status})`);
        const admins = await adminsResponse.json();
        const adminIds = admins.map((admin: { user_id: string }) => admin.user_id).filter(Boolean);
        const subscriptionsResponse = adminIds.length ? await fetch(
          `${supabaseUrl}/rest/v1/web_push_subscriptions?user_id=in.(${adminIds.join(',')})&disabled_at=is.null&select=subscription`,
          { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }, signal: AbortSignal.timeout(10000) },
        ) : null;
        if (subscriptionsResponse && !subscriptionsResponse.ok) throw new Error(`Subscriptions query failed (${subscriptionsResponse.status})`);

        const subscriptions = subscriptionsResponse ? await subscriptionsResponse.json() : [];
        const outcomes = await Promise.allSettled(subscriptions.map((item: { subscription: webpush.PushSubscription }) =>
          webpush.sendNotification(item.subscription, JSON.stringify({
            title: "Nouvelle inscription OVR",
            body: `Un compte ${professional ? "professionnel" : "particulier"} vient d’être créé.`,
            url: "/administration.html",
            tag: `ovr-registration-${text(row.id, "new")}`,
          }))
        ));
        pushStatus = outcomes.length === 0
          ? "no_subscribers"
          : outcomes.some((outcome) => outcome.status === "fulfilled")
            ? "sent"
            : "failed";
        if (pushStatus === "failed") console.error("All OVR push deliveries failed");
      } catch (error) {
        pushStatus = "failed";
        console.error("OVR push delivery failed", error);
      }
    }

    return jsonResponse({ emailSent, pushStatus });
  } catch (error) {
    console.error("OVR registration notification failed", error);
    return jsonResponse({ error: "Unexpected notification error" }, 500);
  }
});
