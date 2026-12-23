begin;
create table public.ovr_driver_approval_email_outbox (
  user_id uuid primary key references auth.users(id) on delete cascade,
  recipient_email text not null,
  first_name text not null,
  -- A fresh immutable event ID avoids collisions even if an account is deleted/recreated.
  delivery_id uuid not null unique default gen_random_uuid(),
  status text not null default 'pending' check(status in ('pending','sending','sent','manual_review')),
  created_at timestamptz not null default now(),
  first_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  attempts integer not null default 0,
  lease_id uuid,
  lease_until timestamptz,
  provider_email_id text,
  sent_at timestamptz
);
alter table public.ovr_driver_approval_email_outbox enable row level security;
revoke all on public.ovr_driver_approval_email_outbox from public,anon,authenticated,service_role;

create or replace function public.ovr_driver_admin_photo_review(p_user_id uuid,p_approved boolean,p_reason text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_first_name text; v_email text;
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501'; end if;
 if p_approved is null or (not p_approved and (p_reason is null or char_length(btrim(p_reason)) not between 1 and 300)) then return false; end if;
 update public.ovr_driver_profiles set
 state=case when p_approved then 'active' else 'pending' end,
 photo_status=case when p_approved then 'approved' else 'rejected' end,
 photo_reason=case when p_approved then null else btrim(p_reason) end
 where user_id=p_user_id and state='pending' and photo_status='pending'
 returning first_name into v_first_name;
 if not found then return false; end if;
 if p_approved then
   select lower(btrim(u.email)) into v_email from auth.users u
   where u.id=p_user_id and u.email_confirmed_at is not null;
   if v_email is null or v_email='' then raise exception 'Adresse chauffeur non confirmée'; end if;
   insert into public.ovr_driver_approval_email_outbox(user_id,recipient_email,first_name)
   values(p_user_id,v_email,v_first_name) on conflict(user_id) do nothing;
 end if;
 return true;
end $$;
revoke all on function public.ovr_driver_admin_photo_review(uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.ovr_driver_admin_photo_review(uuid,boolean,text) to authenticated;

create function public.ovr_driver_approval_email_claim(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v public.ovr_driver_approval_email_outbox%rowtype;
begin
 select * into v from public.ovr_driver_approval_email_outbox where user_id=p_user_id for update;
 if not found then return jsonb_build_object('status','not_queued'); end if;
 if v.status='sent' then return jsonb_build_object('status','sent'); end if;
 if v.status='manual_review' then return jsonb_build_object('status','manual_review'); end if;
 if v.status='sending' and v.lease_until>now() then return jsonb_build_object('status','in_progress'); end if;
 if v.attempts>=8 or (v.first_attempt_at is not null and v.first_attempt_at<=now()-interval '23 hours')
 or not exists(select 1 from public.ovr_driver_profiles p join auth.users u on u.id=p.user_id
   where u.id=p_user_id and u.email_confirmed_at is not null and lower(btrim(u.email))=v.recipient_email
   and p.state='active' and p.photo_status='approved')
 then
   update public.ovr_driver_approval_email_outbox set status='manual_review',lease_id=null,lease_until=null where user_id=p_user_id;
   return jsonb_build_object('status','manual_review');
 end if;
 if v.next_attempt_at>now() then return jsonb_build_object('status','retryable'); end if;
 update public.ovr_driver_approval_email_outbox set status='sending',lease_id=gen_random_uuid(),lease_until=now()+interval '90 seconds',
  attempts=attempts+1,first_attempt_at=coalesce(first_attempt_at,now()) where user_id=p_user_id returning * into v;
 return jsonb_build_object('status','claimed','lease_id',v.lease_id,'delivery_id',v.delivery_id,'recipient_email',v.recipient_email,'first_name',v.first_name);
end $$;

create function public.ovr_driver_approval_email_finish(p_user_id uuid,p_lease_id uuid,p_provider_email_id text,p_retryable boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_email_id text := nullif(btrim(p_provider_email_id),'');
begin
 if p_lease_id is null or p_retryable is null or (v_email_id is not null and char_length(v_email_id)>128) then return false; end if;
 update public.ovr_driver_approval_email_outbox set
 status=case when v_email_id is not null then 'sent' when p_retryable then 'pending' else 'manual_review' end,
 provider_email_id=v_email_id,
 sent_at=case when v_email_id is not null then now() else null end,
 next_attempt_at=case when p_retryable and v_email_id is null then now()+interval '1 minute' else now() end,
 lease_id=null,lease_until=null
 where user_id=p_user_id and lease_id=p_lease_id and status='sending';
 return found;
end $$;
revoke all on function public.ovr_driver_approval_email_claim(uuid),public.ovr_driver_approval_email_finish(uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_approval_email_claim(uuid),public.ovr_driver_approval_email_finish(uuid,uuid,text,boolean) to service_role;
create function public.ovr_driver_approval_email_status(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v public.ovr_driver_approval_email_outbox%rowtype;
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501'; end if;
 select * into v from public.ovr_driver_approval_email_outbox where user_id=p_user_id;
 if not found then return jsonb_build_object('sent',false,'status','not_queued'); end if;
 if v.status='sent' then return jsonb_build_object('sent',true,'status','sent','sent_at',v.sent_at); end if;
 if v.status='sending' and v.lease_until>now() then return jsonb_build_object('sent',false,'status','in_progress'); end if;
 if v.status='manual_review' or v.attempts>=8 or (v.first_attempt_at is not null and v.first_attempt_at<=now()-interval '23 hours') then
   return jsonb_build_object('sent',false,'status','manual_review');
 end if;
 return jsonb_build_object('sent',false,'status','retryable','next_retry_at',v.next_attempt_at);
end $$;
revoke all on function public.ovr_driver_approval_email_status(uuid) from public,anon,authenticated;
grant execute on function public.ovr_driver_approval_email_status(uuid) to authenticated;
commit;
