begin;
set local lock_timeout='5s';
create table ovr_driver_dispatch.driver_current_contact (
 user_id uuid primary key references auth.users(id) on delete cascade,
 phone text not null default '',
 address jsonb not null default '{}'::jsonb check(jsonb_typeof(address)='object'),
 additional_info text not null default '' check(char_length(additional_info)<=1000),
 license_years integer check(license_years between 0 and 99),
 updated_at timestamptz not null default now()
);
alter table ovr_driver_dispatch.driver_current_contact enable row level security;
revoke all on ovr_driver_dispatch.driver_current_contact from public,anon,authenticated,service_role;

-- The original onboarding dossier, verified name, portrait, permit attachments
-- and all shared myOVR profile fields are unchanged. Only the current role
-- contact data are owned by this private table.
create or replace function ovr_driver_dispatch.driver_current_contact(p_user_id uuid)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object(
   'phone',case when c.user_id is not null then c.phone else coalesce(p.phone,'') end,
   'address',case when c.user_id is not null then c.address else coalesce(d.onboarding_preferences->'address','{}'::jsonb) end,
   'additional_info',coalesce(c.additional_info,''),
   'license_years',coalesce(c.license_years,case when jsonb_typeof(d.onboarding_preferences->'license_years')='number' and coalesce(d.onboarding_preferences->>'license_years','') ~ '^(0|[1-9][0-9]?)$' then (d.onboarding_preferences->>'license_years')::int end),
   'updated_at',c.updated_at)
 from public.ovr_driver_profiles d left join public.profiles p on p.id=d.user_id
 left join ovr_driver_dispatch.driver_current_contact c on c.user_id=d.user_id
 where d.user_id=p_user_id;
$$;
revoke all on function ovr_driver_dispatch.driver_current_contact(uuid) from public,anon,authenticated,service_role;

create or replace function public.ovr_driver_profile_contact_self(p_action text default 'get',p_phone text default null,p_address jsonb default null,p_additional_info text default null,p_license_years integer default null,p_share_phone boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); d public.ovr_driver_profiles%rowtype; normal_phone text; street text; postal text; city text; details text;
begin
 if actor is null or public.ovr_driver_current_session() is null or not exists(select 1 from auth.users u where u.id=actor and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())) then raise exception 'Session chauffeur vérifiée requise' using errcode='42501';end if;
 if p_action='set' then select * into d from public.ovr_driver_profiles where user_id=actor for update;
 else select * into d from public.ovr_driver_profiles where user_id=actor;end if;
 if d.user_id is null or d.archived_at is not null or d.state not in ('active','pending') or not coalesce(public.ovr_driver_secret_unlocked(),false) then raise exception 'Accès chauffeur indisponible' using errcode='42501';end if;
 if p_action='get' then return ovr_driver_dispatch.driver_current_contact(actor);end if;
 if p_action is distinct from 'set' then raise exception 'Action non autorisée' using errcode='22023';end if;
 if p_phone is null or char_length(p_phone)>30 or p_phone !~ '^[+0-9 .()-]*$' then raise exception 'Téléphone invalide' using errcode='22023';end if;
 normal_phone:=regexp_replace(btrim(p_phone),'[[:space:]().-]','','g');
 if p_address is null or jsonb_typeof(p_address)<>'object' or p_address-array['street','postal_code','city']<>'{}'::jsonb
 or jsonb_typeof(p_address->'street') is distinct from 'string' or jsonb_typeof(p_address->'postal_code') is distinct from 'string' or jsonb_typeof(p_address->'city') is distinct from 'string' then
 raise exception 'Adresse invalide' using errcode='22023';end if;
 street:=btrim(p_address->>'street');postal:=btrim(p_address->>'postal_code');city:=btrim(p_address->>'city');
 if length(street)>180 or length(postal)>12 or length(city)>100 or (street||postal||city) ~ '[[:cntrl:]]'
 or (postal<>'' and postal !~ '^[[:alnum:] -]+$') then raise exception 'Adresse invalide' using errcode='22023';end if;
 if normal_phone ~ '^[67][0-9]{8}$' and postal ~ '^[0-9]{5}$' then normal_phone:='0'||normal_phone;end if;
 if normal_phone<>'' and not(normal_phone ~ '^([+][1-9][0-9]{7,14}|0[1-9][0-9]{8})$' and coalesce(p_share_phone,false)) then raise exception 'Confirmez un numéro de contact chauffeur valide' using errcode='22023';end if;

 details:=btrim(coalesce(p_additional_info,''));
 if char_length(details)>1000 or regexp_replace(details,E'[\\t\\n\\r]','','g') ~ '[[:cntrl:]]' then raise exception 'Informations complémentaires invalides' using errcode='22023';end if;
 if p_license_years is not null and not (p_license_years between 0 and 99) then raise exception 'Nombre d’années de permis invalide' using errcode='22023';end if;
 insert into ovr_driver_dispatch.driver_current_contact(user_id,phone,address,additional_info,license_years)
 values(actor,normal_phone,jsonb_build_object('street',street,'postal_code',postal,'city',city),details,p_license_years)
 on conflict(user_id) do update set phone=excluded.phone,address=excluded.address,additional_info=excluded.additional_info,license_years=excluded.license_years,updated_at=now();
 return ovr_driver_dispatch.driver_current_contact(actor);
end $$;
revoke all on function public.ovr_driver_profile_contact_self(text,text,jsonb,text,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_profile_contact_self(text,text,jsonb,text,integer,boolean) to authenticated;

-- Self-service archive matches OVR's existing driver-role retirement design.
-- No auth.users deletion, no deletion of customer data, bookings or history.
create or replace function public.ovr_driver_close_account_self(p_confirmation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); d public.ovr_driver_profiles%rowtype;
begin
 if p_confirmation is distinct from 'SUPPRIMER MON ESPACE CHAUFFEUR' then raise exception 'Confirmation requise' using errcode='22023';end if;
 if actor is null or public.ovr_driver_current_session() is null or not exists(select 1 from auth.users u where u.id=actor and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())) then raise exception 'Session chauffeur vérifiée requise' using errcode='42501';end if;
 -- Dispatch first locks the booking then the profile before writing acceptance.
 -- Holding this profile row prevents new assignments during closure. Do not
 -- lock bookings (avoids the inverse lock order).
 select * into d from public.ovr_driver_profiles where user_id=actor for update;
 if d.user_id is null then return jsonb_build_object('state','unavailable');end if;
 if d.archived_at is not null then return jsonb_build_object('state','closed');end if;
 if exists(select 1 from public.ovr_driver_secret_answers a where a.user_id=actor) and not coalesce(public.ovr_driver_secret_unlocked(),false) then raise exception 'Confirmez votre identité chauffeur' using errcode='42501';end if;
 if exists(select 1 from ovr_driver_dispatch.responses r join public.customer_bookings b on b.id=r.booking_id where r.driver_id=actor and r.decision='accepted' and b.status in ('pending_validation','under_review','accepted','in_progress')) then
  return jsonb_build_object('state','has_assignment');
 end if;
 update public.ovr_driver_profiles set state='suspended',archived_at=clock_timestamp() where user_id=actor;
 delete from public.ovr_driver_secret_sessions where user_id=actor;
 insert into ovr_driver_dispatch.mission_alert_preferences(driver_id,enabled) values(actor,false)
 on conflict(driver_id) do update set enabled=false,updated_at=now();
 insert into public.ovr_driver_admin_state_audit(actor_user_id,driver_user_id,action,old_state,new_state)
 values(actor,actor,'archive',d.state,'suspended');
 return jsonb_build_object('state','closed');
end $$;
revoke all on function public.ovr_driver_close_account_self(text) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_close_account_self(text) to authenticated;

CREATE OR REPLACE FUNCTION public.ovr_driver_secret_unlocked()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select public.ovr_driver_current_session() is not null and not exists(select 1 from public.ovr_driver_profiles closed where closed.user_id=auth.uid() and closed.archived_at is not null) and (
   exists (select 1 from public.ovr_driver_secret_sessions s
    where s.session_id=public.ovr_driver_current_session() and s.user_id=auth.uid() and s.verified_until>now())
   or (
    exists (select 1 from public.ovr_driver_profiles d where d.user_id=auth.uid() and d.state in ('active','pending'))
    and exists (select 1 from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null)
    and not exists (select 1 from public.ovr_driver_secret_answers a where a.user_id=auth.uid())
   )
 );
$function$
;

CREATE OR REPLACE FUNCTION public.ovr_driver_profile_self()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select case
   when d.archived_at is not null then jsonb_build_object('state','archived')
   when a.user_id is not null and not public.ovr_driver_secret_unlocked() then jsonb_build_object('state','secret_required','question_id',a.question_id)
   else jsonb_build_object('state',d.state,'photo_status',d.photo_status,'photo_reason',d.photo_reason,'secret_enabled',a.user_id is not null)
 end
 from (select auth.uid() as user_id) u
 left join public.ovr_driver_profiles d on d.user_id=u.user_id
 left join public.ovr_driver_secret_answers a on a.user_id=u.user_id
 where public.ovr_driver_current_session() is not null and (d.user_id is not null or a.user_id is not null);
$function$
;

CREATE OR REPLACE FUNCTION public.ovr_driver_dossier_self()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'current_contact',ovr_driver_dispatch.driver_current_contact(d.user_id),
    'first_name',d.first_name,'last_name',d.last_name,'photo_status',d.photo_status,
    'address',jsonb_build_object(
      'street',d.onboarding_preferences->'address'->'street',
      'postal_code',d.onboarding_preferences->'address'->'postal_code',
      'city',d.onboarding_preferences->'address'->'city'),
    'license_years',d.onboarding_preferences->'license_years',
    'missions',d.onboarding_preferences->'missions','days',d.onboarding_preferences->'days',
    'periods',d.onboarding_preferences->'periods','on_call',d.onboarding_preferences->'on_call',
    'area',d.onboarding_preferences->'area','mobility_interest',d.onboarding_preferences->'mobility_interest',
    'permit_received',exists(
      select 1 from public.ovr_followup_requests r where r.target_user_id=d.user_id and r.scope='driver'
        and r.purpose='driver_license_onboarding' and r.status='submitted' and r.document_path is not null
    ),
    'portrait_available',exists(
      select 1 from storage.objects o where o.bucket_id='ovr-driver-portraits'
        and o.name=d.user_id::text||'/portrait.jpg' and o.owner_id=d.user_id::text
    )
  )
  from public.ovr_driver_profiles d
  where d.user_id=auth.uid() and public.ovr_driver_license_member_allowed();
$function$
;

CREATE OR REPLACE FUNCTION public.ovr_driver_admin_profile_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(d)) from (
   select p.user_id,p.first_name,p.last_name,u.email,p.state,p.photo_status,p.photo_reason,p.created_at,p.onboarding_preferences,ovr_driver_dispatch.driver_current_contact(p.user_id) as current_contact
   from public.ovr_driver_profiles p join auth.users u on u.id=p.user_id
   where p.archived_at is null
   order by (p.photo_status='pending') desc nulls last,p.created_at desc limit 250
 ) d),'[]'::jsonb);
end $function$
;

CREATE OR REPLACE FUNCTION public.ovr_myovr_assigned_driver_contact(p_owner uuid, p_booking_id uuid)
 RETURNS TABLE(booking_id uuid, first_name text, portrait_path text, license_years integer, phone text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select b.id,btrim(p.first_name),photo.name,
  (ovr_driver_dispatch.driver_current_contact(p.user_id)->>'license_years')::int,
  case when b.status in ('accepted','in_progress') and b.pickup_at is not null and b.duration_seconds>0
         and current_timestamp < b.pickup_at + ceil(b.duration_seconds / 60.0)::int * interval '1 minute'
      then case when v.number ~ '^([+]([1-9][0-9]{7,14})|0[1-9][0-9]{8})$' then v.number
       when v.number ~ '^[67][0-9]{8}$' and ovr_driver_dispatch.driver_current_contact(p.user_id)->'address'->>'postal_code' ~ '^[0-9]{5}$' then '0'||v.number end end
 from public.customer_bookings b
 join auth.users owner_user on owner_user.id=b.user_id
 join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.decision='accepted'
 join public.ovr_driver_profiles p on p.user_id=r.driver_id and p.state='active' and p.photo_status='approved' and p.archived_at is null
 join storage.objects photo on photo.bucket_id='ovr-driver-portraits'
  and photo.name=p.user_id::text||'/portrait.jpg' and photo.owner_id=p.user_id::text
 left join lateral (select ovr_driver_dispatch.driver_current_contact(p.user_id)->>'phone' as phone) profile on true
 cross join lateral (select regexp_replace(btrim(profile.phone),'[[:space:]().-]','','g') as number) v
 where b.id=p_booking_id and b.user_id=p_owner and b.status in ('accepted','in_progress','completed')
   and owner_user.email_confirmed_at is not null and (owner_user.banned_until is null or owner_user.banned_until<=now())
   and ovr_driver_dispatch.driver_eligible(p.user_id)
   and char_length(btrim(p.first_name)) between 1 and 80;
$function$
;

CREATE OR REPLACE FUNCTION public.ovr_booking_confirmation_portrait(p_booking_id uuid, p_event_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select jsonb_build_object('first_name',btrim(p.first_name),'portrait_path',o.name, 'license_years', (ovr_driver_dispatch.driver_current_contact(p.user_id)->>'license_years')::integer, 'rating_average', (select round(avg(f.rating),1) from ovr_driver_dispatch.driver_feedback f where f.driver_id=p.user_id and f.rating is not null and f.handled_at is not null and not f.dismissed and exists(select 1 from public.customer_bookings rb where rb.id=f.booking_id and rb.status in ('accepted','in_progress','completed'))), 'rating_count', (select count(f.rating) from ovr_driver_dispatch.driver_feedback f where f.driver_id=p.user_id and f.rating is not null and f.handled_at is not null and not f.dismissed and exists(select 1 from public.customer_bookings rb where rb.id=f.booking_id and rb.status in ('accepted','in_progress','completed'))), 'driver_phone', case when regexp_replace(btrim(contact.phone),'[[:space:]().-]','','g') ~ '^[67][0-9]{8}$' and ovr_driver_dispatch.driver_current_contact(p.user_id)->'address'->>'postal_code' ~ '^[0-9]{5}$' then '0'||regexp_replace(btrim(contact.phone),'[[:space:]().-]','','g') when btrim(coalesce(contact.phone,'')) ~ '^[+0-9 .()/-]{8,22}$' and length(regexp_replace(contact.phone,'[^0-9]','','g')) between 8 and 15 then btrim(contact.phone) else null end)
 from public.customer_bookings b
 join public.customer_booking_status_history h on h.booking_id=b.id and h.id=p_event_id and h.status='accepted'
 join public.customer_booking_email_outbox n on n.booking_id=b.id and n.event_id=h.id and n.event_type='status_changed'
 join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.decision='accepted'
 join public.ovr_driver_profiles p on p.user_id=r.driver_id and p.state='active' and p.photo_status='approved' and p.archived_at is null
 join auth.users u on u.id=p.user_id and u.email_confirmed_at is not null
 left join lateral (select ovr_driver_dispatch.driver_current_contact(p.user_id)->>'phone' as phone) contact on true
 join storage.objects o on o.bucket_id='ovr-driver-portraits' and o.owner_id=p.user_id::text and o.name=p.user_id::text||'/portrait.jpg'
 where b.id=p_booking_id and b.status in ('accepted','in_progress')
   and btrim(p.first_name)<>''
   and n.delivery_status in ('pending','failed')
   and o.metadata->>'mimetype'='image/jpeg'
   and case when o.metadata->>'size' ~ '^[0-9]{1,8}$'
            then (o.metadata->>'size')::integer between 1 and 2097152 else false end
   and not exists(select 1 from public.customer_booking_status_history newer
     where newer.booking_id=b.id and newer.created_at>h.created_at
       and newer.status in ('under_review','accepted','refused','cancelled','completed'))
 limit 1;
$function$
;

notify pgrst,'reload schema';
commit;
