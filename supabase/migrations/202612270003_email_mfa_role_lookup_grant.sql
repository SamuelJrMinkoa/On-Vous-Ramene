-- The email second-factor Edge Function uses the service role to identify
-- whether the authenticated user is OVR Admin or OVR Club. Grant only the two
-- columns required by its lookup; client roles receive no additional access.
grant select (user_id, role) on public.user_roles to service_role;

notify pgrst, 'reload schema';
