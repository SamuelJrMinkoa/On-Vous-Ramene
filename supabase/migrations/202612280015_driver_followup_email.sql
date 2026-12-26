begin;
create table public.ovr_driver_followup_email_outbox (
 request_id uuid primary key references public.ovr_followup_requests(id) on delete cascade,
 recipient_email text,
 status text not null default 'pending' check(status in ('pending','sending','sent','manual_review','ineligible')),
 first_attempt_at timestamptz,
 next_attempt_at timestamptz not null default now(),
 lease_id uuid,
 lease_until timestamptz,
 provider_email_id text,
 attempts integer not null default 0 check(attempts between 0 and 8),
 sent_at timestamptz
);
alter table public.ovr_driver_followup_email_outbox enable row level security;
revoke all on public.ovr_driver_followup_email_outbox from public,anon,authenticated,service_role;

create function public.ovr_queue_driver_followup_email()
returns trigger language plpgsql security definer set search_path='' as $$
declare recipient text;
begin
 if new.scope<>'driver' or new.status<>'requested' or new.requested_by is null
    or new.requested_by is distinct from auth.uid()
    or not coalesce(public.is_ovr_admin(),false)
    or coalesce(to_jsonb(new)->>'purpose','general')<>'general'
    or 'driver_license_onboarding' in (coalesce(to_jsonb(new)->>'source',''),coalesce(to_jsonb(new)->>'kind',''),
      coalesce(to_jsonb(new)->>'type',''),coalesce(to_jsonb(new)->>'request_type','')) then return new; end if;
 select lower(nullif(btrim(u.email),'')) into recipient from auth.users u
 where u.id=new.target_user_id and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now());
 insert into public.ovr_driver_followup_email_outbox(request_id,recipient_email,status)
 values(new.id,recipient,case when recipient is null then 'ineligible' else 'pending' end)
 on conflict(request_id) do nothing;
 return new;
end $$;
revoke all on function public.ovr_queue_driver_followup_email() from public,anon,authenticated,service_role;
create trigger ovr_driver_followup_email_on_create after insert on public.ovr_followup_requests
 for each row execute function public.ovr_queue_driver_followup_email();

create function public.ovr_driver_followup_email_status(p_request_ids uuid[])
returns table(request_id uuid,status text) language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.is_ovr_admin(),false) then
  raise exception 'Administrator access required.' using errcode='42501'; end if;
 if coalesce(cardinality(p_request_ids),0) not between 1 and 50 then return; end if;
 return query select q.request_id,q.status from public.ovr_driver_followup_email_outbox q
 where q.request_id=any(p_request_ids);
end $$;
create function public.ovr_driver_followup_email_claim(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q public.ovr_driver_followup_email_outbox%rowtype; ts timestamptz:=clock_timestamp();
begin
 select * into q from public.ovr_driver_followup_email_outbox where request_id=p_request_id for update;
 if not found then return jsonb_build_object('status','not_queued'); end if;
 if q.status in ('sent','manual_review','ineligible') then return jsonb_build_object('status',q.status); end if;
 if q.status='sending' and q.lease_until>ts then return jsonb_build_object('status','in_progress'); end if;
 if q.attempts>=8 or q.first_attempt_at<=ts-interval '23 hours' then
  update public.ovr_driver_followup_email_outbox set status='manual_review',lease_id=null,lease_until=null where request_id=p_request_id;
  return jsonb_build_object('status','manual_review');
 end if;
 if not exists(
  select 1 from public.ovr_followup_requests r join auth.users u on u.id=r.target_user_id
  where r.id=p_request_id and r.scope='driver' and r.status='requested'
   and lower(btrim(u.email))=q.recipient_email and u.email_confirmed_at is not null
   and (u.banned_until is null or u.banned_until<=ts)
   and public.ovr_followup_is_eligible('driver',r.target_user_id,null)
 ) then
  update public.ovr_driver_followup_email_outbox set status='ineligible',lease_id=null,lease_until=null where request_id=p_request_id;
  return jsonb_build_object('status','ineligible');
 end if;
 if q.next_attempt_at>ts then return jsonb_build_object('status','retryable'); end if;
 update public.ovr_driver_followup_email_outbox set status='sending',lease_id=gen_random_uuid(),
  lease_until=ts+interval '90 seconds',attempts=q.attempts+1,first_attempt_at=coalesce(q.first_attempt_at,ts)
 where request_id=p_request_id returning * into q;
 return jsonb_build_object('status','claimed','lease_id',q.lease_id,'recipient_email',q.recipient_email);
end $$;
create function public.ovr_driver_followup_email_finish(p_request_id uuid,p_lease_id uuid,p_provider_email_id text,p_retryable boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare provider text:=nullif(btrim(p_provider_email_id),'');
begin
 if p_request_id is null or p_lease_id is null or p_retryable is null or char_length(provider)>128 then return false; end if;
 update public.ovr_driver_followup_email_outbox set
  status=case when provider is not null then 'sent' when p_retryable then 'pending' else 'manual_review' end,
  provider_email_id=provider,sent_at=case when provider is not null then clock_timestamp() else null end,
  next_attempt_at=clock_timestamp()+interval '1 minute',lease_id=null,lease_until=null
 where request_id=p_request_id and lease_id=p_lease_id and status='sending';
 return found;
end $$;
revoke all on function public.ovr_driver_followup_email_status(uuid[]),public.ovr_driver_followup_email_claim(uuid),public.ovr_driver_followup_email_finish(uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_followup_email_status(uuid[]) to authenticated;
grant execute on function public.ovr_driver_followup_email_claim(uuid),public.ovr_driver_followup_email_finish(uuid,uuid,text,boolean) to service_role;
notify pgrst,'reload schema';
commit;
