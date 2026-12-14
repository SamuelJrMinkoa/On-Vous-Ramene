-- Diagnostic Supabase OVR strictement en lecture seule.
-- À exécuter dans SQL Editor après les trois migrations. Chaque instruction est un SELECT.

-- 1) Présence des tables OVR et état RLS.
select n.nspname as schema_name,
       c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
  and c.relname in (
    'profiles', 'user_roles', 'businesses', 'event_requests',
    'admin_request_notes', 'account_consents', 'admin_notifications',
    'admin_permissions', 'web_push_subscriptions'
  )
order by c.relname;

-- 2) Colonnes, types, nullabilité et valeurs par défaut des tables OVR.
select table_name, ordinal_position, column_name, data_type,
       is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'profiles', 'user_roles', 'businesses', 'event_requests',
    'admin_request_notes', 'account_consents', 'admin_notifications',
    'admin_permissions', 'web_push_subscriptions'
  )
order by table_name, ordinal_position;

-- 3) Politiques RLS présentes et expressions USING / WITH CHECK.
select schemaname, tablename, policyname, permissive, roles,
       cmd, qual as using_expression, with_check
from pg_policies
where schemaname = 'public'
  and tablename in (
    'profiles', 'user_roles', 'businesses', 'event_requests',
    'admin_request_notes', 'account_consents', 'admin_notifications',
    'admin_permissions', 'web_push_subscriptions'
  )
order by tablename, policyname;

-- 4) Déclencheurs utilisateur OVR sur les tables publiques et auth.users.
select trigger_ns.nspname as table_schema,
       table_rel.relname as table_name,
       trigger_row.tgname as trigger_name,
       pg_get_triggerdef(trigger_row.oid, true) as trigger_definition,
       function_ns.nspname as function_schema,
       function_row.proname as function_name,
       trigger_row.tgenabled as enabled_state
from pg_trigger trigger_row
join pg_class table_rel on table_rel.oid = trigger_row.tgrelid
join pg_namespace trigger_ns on trigger_ns.oid = table_rel.relnamespace
join pg_proc function_row on function_row.oid = trigger_row.tgfoid
join pg_namespace function_ns on function_ns.oid = function_row.pronamespace
where not trigger_row.tgisinternal
  and (
    (trigger_ns.nspname = 'public' and table_rel.relname in (
      'profiles', 'user_roles', 'businesses', 'event_requests',
      'admin_request_notes', 'admin_notifications', 'account_consents'
    ))
    or (trigger_ns.nspname = 'auth' and table_rel.relname = 'users')
  )
order by trigger_ns.nspname, table_rel.relname, trigger_row.tgname;

-- 5) Fonctions de sécurité/authentification OVR et droits d'exécution par rôle.
select routine_ns.nspname as function_schema,
       routine_row.proname as function_name,
       pg_get_function_identity_arguments(routine_row.oid) as arguments,
       routine_row.prosecdef as security_definer,
       routine_row.proconfig as function_settings,
       has_function_privilege('anon', routine_row.oid, 'EXECUTE') as anon_can_execute,
       has_function_privilege('authenticated', routine_row.oid, 'EXECUTE') as authenticated_can_execute,
       pg_get_functiondef(routine_row.oid) as function_definition
from pg_proc routine_row
join pg_namespace routine_ns on routine_ns.oid = routine_row.pronamespace
where routine_ns.nspname = 'public'
  and routine_row.proname in (
    'is_ovr_admin', 'has_ovr_permission', 'complete_ovr_registration',
    'bootstrap_ovr_user', 'admin_set_business_status', 'admin_set_request_status',
    'admin_set_customer_status', 'admin_set_user_role', 'upsert_ovr_business_profile',
    'notify_ovr_account_registration', 'dedupe_ovr_account_registration_notification'
  )
order by routine_row.proname, arguments;

-- 6) Table-level grants actuellement accordés aux rôles API.
select table_name, grantee, privilege_type, is_grantable
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('anon', 'authenticated')
  and table_name in (
    'profiles', 'user_roles', 'businesses', 'event_requests',
    'admin_request_notes', 'account_consents', 'admin_notifications',
    'admin_permissions', 'web_push_subscriptions'
  )
order by table_name, grantee, privilege_type;

-- 7) Grants par colonne, notamment pour vérifier les champs sensibles accessibles en écriture.
select table_name, column_name, grantee, privilege_type, is_grantable
from information_schema.column_privileges
where table_schema = 'public'
  and grantee in ('anon', 'authenticated')
  and table_name in (
    'profiles', 'user_roles', 'businesses', 'event_requests',
    'admin_request_notes', 'account_consents', 'admin_notifications',
    'admin_permissions', 'web_push_subscriptions'
  )
order by table_name, column_name, grantee, privilege_type;

-- 8) Contraintes de rôles/statuts/identifiants, y compris les clés étrangères.
select table_rel.relname as table_name,
       constraint_row.conname as constraint_name,
       constraint_row.contype as constraint_type,
       pg_get_constraintdef(constraint_row.oid, true) as definition
from pg_constraint constraint_row
join pg_class table_rel on table_rel.oid = constraint_row.conrelid
join pg_namespace table_ns on table_ns.oid = table_rel.relnamespace
where table_ns.nspname = 'public'
  and table_rel.relname in (
    'profiles', 'user_roles', 'businesses', 'event_requests',
    'admin_request_notes', 'account_consents', 'admin_notifications',
    'admin_permissions', 'web_push_subscriptions'
  )
order by table_rel.relname, constraint_row.conname;

-- 9) Présence éventuelle de la table des notifications dans Realtime.
select pubname, schemaname, tablename
from pg_publication_tables
where schemaname = 'public'
  and tablename = 'admin_notifications'
order by pubname;
