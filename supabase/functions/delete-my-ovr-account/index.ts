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
  try {
    const body = await request.json();
    confirmation = typeof body?.confirmation === "string" ? body.confirmation.trim() : "";
  } catch {
    return response({ error: "Requête invalide." }, 400, origin);
  }
  if (confirmation !== "SUPPRIMER") return response({ error: "Confirmez la suppression dans votre espace." }, 400, origin);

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

    const adminClient = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: role, error: roleError } = await adminClient
      .from("user_roles")
      .select("role")
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if (roleError) throw roleError;
    if (role?.role !== "customer") return response({ error: "Cette action est réservée au compte client My OVR." }, 403, origin);

    const { data: profile } = await adminClient.from("profiles").select("avatar_path").eq("id", userData.user.id).maybeSingle();
    const { error: deleteError } = await adminClient.rpc("delete_ovr_customer_account", { target_user_id: userData.user.id });
    if (deleteError) {
      if (deleteError.code === "23503") return response({ error: deleteError.message }, 409, origin);
      console.error("My OVR account deletion RPC failed", deleteError.code || "unknown");
      return response({ error: "Le compte n’a pas pu être supprimé. Contactez OVR pour obtenir de l’aide." }, 500, origin);
    }

    if (typeof profile?.avatar_path === "string" && profile.avatar_path.startsWith(`${userData.user.id}/`)) {
      const { error: avatarError } = await adminClient.storage.from("my-ovr-avatars").remove([profile.avatar_path]);
      if (avatarError) console.error("An orphaned private OVR avatar requires cleanup.");
    }
    return response({ deleted: true }, 200, origin);
  } catch (error) {
    console.error("My OVR account deletion failed", error instanceof Error ? error.message : "unknown error");
    return response({ error: "Une erreur est survenue pendant la suppression. Contactez OVR." }, 500, origin);
  }
});
