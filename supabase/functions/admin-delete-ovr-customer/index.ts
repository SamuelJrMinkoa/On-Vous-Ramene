import { createClient } from "npm:@supabase/supabase-js@2.90.1";

const origin = "https://admin.onvousramene.com";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const headers = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type", "Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin" };
const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req) => {
  if (req.headers.get("origin") !== origin) return reply(403, { code: "origin" });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply(405, { code: "method" });
  const token = req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply(401, { code: "signin" });
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !publicKey || !serviceKey) return reply(503, { code: "unavailable" });
    const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
    const api = createClient(url, publicKey, { auth });
    const { data: identity, error: invalid } = await api.auth.getUser(token);
    if (invalid || !identity.user || !uuid.test(identity.user.id)) return reply(401, { code: "signin" });
    const body = await req.json().catch(() => null);
    if (!body || typeof body.targetUserId !== "string" || !uuid.test(body.targetUserId) || body.confirmation !== "SUPPRIMER") return reply(400, { code: "input" });
    const segment = token.split(".")[1]?.replaceAll("-", "+").replaceAll("_", "/") || "";
    const claims = JSON.parse(atob(segment.padEnd(Math.ceil(segment.length / 4) * 4, "=")));
    if (claims.sub !== identity.user.id || typeof claims.session_id !== "string" || !uuid.test(claims.session_id)) return reply(401, { code: "signin" });
    const server = createClient(url, serviceKey, { auth });
    const { data, error } = await server.rpc("admin_delete_ovr_customer", { actor_user_id: identity.user.id, actor_session_id: claims.session_id, target_user_id: body.targetUserId, confirmation: body.confirmation });
    if (error?.code === "23503") return reply(409, { code: "linked_records" });
    if (error?.code === "42501") return reply(403, { code: "permission" });
    if (error || data !== true) return reply(503, { code: "not_confirmed" });
    return reply(200, { deleted: true });
  } catch {
    return reply(503, { code: "not_confirmed" });
  }
});
