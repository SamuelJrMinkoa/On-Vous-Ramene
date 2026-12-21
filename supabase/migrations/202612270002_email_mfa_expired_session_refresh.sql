-- Allow a fresh email factor when a previously verified Supabase session's
-- 12-hour email proof has expired. Keep the 60-second resend throttle.
create or replace function public.issue_ovr_email_mfa(
  requested_session_id uuid, requested_user_id uuid, requested_code_hash text, requested_expires_at timestamptz
)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.email_mfa_sessions(session_id, user_id, code_hash, sent_at, expires_at, attempts, verified_until, updated_at)
  values (requested_session_id, requested_user_id, requested_code_hash, now(), requested_expires_at, 0, null, now())
  on conflict (session_id) do update set
    code_hash = excluded.code_hash, sent_at = now(), expires_at = excluded.expires_at,
    attempts = 0, verified_until = null, updated_at = now()
  where public.email_mfa_sessions.user_id = excluded.user_id
    and (public.email_mfa_sessions.verified_until is null or public.email_mfa_sessions.verified_until <= now())
    and public.email_mfa_sessions.sent_at <= now() - interval '60 seconds';
  return found;
end;
$$;
