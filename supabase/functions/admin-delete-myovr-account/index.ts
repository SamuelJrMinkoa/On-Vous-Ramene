import { createClient } from 'npm:@supabase/supabase-js@2';

const allowedOrigins = new Set(['https://admin.onvousramene.com', 'https://onvousramene.com', 'https://www.onvousramene.com']);
const reply = (request: Request, body: unknown, status = 200) => {
  const origin = request.headers.get('Origin') || '';
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  if (allowedOrigins.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info');
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    headers.set('Vary', 'Origin');
  }
  return new Response(request.method === 'OPTIONS' ? null : JSON.stringify(body), { status, headers });
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return reply(request, {}, 204);
  if (request.method !== 'POST') return reply(request, { error: 'Méthode non autorisée.' }, 405);
  const origin = request.headers.get('Origin') || '';
  if (origin && !allowedOrigins.has(origin)) return reply(request, { error: 'Origine non autorisée.' }, 403);
  const authorization = request.headers.get('Authorization') || '';
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return reply(request, { error: 'Session administrateur requise.' }, 401);
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return reply(request, { error: 'La suppression sécurisée est temporairement indisponible.' }, 503);

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return reply(request, { error: 'Requête invalide.' }, 400); }
  const userId = typeof body.userId === 'string' ? body.userId : '';
  if (!userId || body.confirmed !== true) return reply(request, { error: 'Confirmez la suppression depuis OVR Admin.' }, 400);

  const authClient = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: caller, error: callerError } = await authClient.auth.getUser();
  if (callerError || !caller.user || caller.user.email?.toLowerCase() !== 'contact@onvousramene.fr') return reply(request, { error: 'Accès réservé à l’administrateur OVR autorisé.' }, 403);
  const adminClient = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: role, error: roleError } = await adminClient.from('user_roles').select('role').eq('user_id', caller.user.id).maybeSingle();
  if (roleError || role?.role !== 'admin') return reply(request, { error: 'Droits administrateur non confirmés.' }, 403);
  if (userId === caller.user.id) return reply(request, { error: 'Le compte administrateur ne peut pas être supprimé depuis cette action.' }, 403);
  const { data: targetRole, error: targetRoleError } = await adminClient.from('user_roles').select('role').eq('user_id', userId).maybeSingle();
  if (targetRoleError) return reply(request, { error: 'Le compte cible n’a pas pu être vérifié.' }, 503);
  if (targetRole?.role !== 'customer') return reply(request, { error: 'Cette action est réservée aux comptes particuliers myOVR.' }, 403);
  const { data: profile } = await adminClient.from('profiles').select('avatar_path').eq('id', userId).maybeSingle();
  const { error } = await adminClient.rpc('delete_ovr_customer_account', { target_user_id: userId });
  if (error) {
    console.error('OVR Admin customer deletion RPC rejected', error.code || 'database_error');
    const message = error.code === '23503'
      ? 'Ce compte est associé à des données professionnelles ou administratives qui nécessitent une vérification par OVR.'
      : error.code === 'P0002' ? 'Le compte myOVR est introuvable.' : 'La suppression du compte a échoué. Les données existantes ont été conservées.';
    return reply(request, { error: message }, error.code === '23503' ? 409 : 500);
  }
  if (typeof profile?.avatar_path === 'string' && profile.avatar_path.startsWith(`${userId}/`)) {
    const { error: avatarError } = await adminClient.storage.from('my-ovr-avatars').remove([profile.avatar_path]);
    if (avatarError) console.error('OVR Admin deleted account has a private avatar pending cleanup');
  }
  return reply(request, { deleted: true });
});
