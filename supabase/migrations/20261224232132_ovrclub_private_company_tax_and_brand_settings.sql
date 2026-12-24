begin;
-- Additive, after OVR Club verified-access closure. No quote, invoice or payment change.
create schema ovrclub_company_private;
revoke all on schema ovrclub_company_private from public,anon,authenticated;
create table ovrclub_company_private.settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  activity jsonb check (activity is null or jsonb_typeof(activity)='object'),
  tax jsonb check (tax is null or jsonb_typeof(tax)='object'),
  updated_at timestamptz not null default now()
);
alter table ovrclub_company_private.settings enable row level security;
revoke all on ovrclub_company_private.settings from public,anon,authenticated;

create function ovrclub_company_private.context_id(p_lock boolean)
returns uuid language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid(); b uuid;
begin
  if u is null or coalesce(public.ovr_professional_aal_satisfied(),false) is not true
    or not exists(select 1 from public.user_roles where user_id=u and role='professional')
    or not exists(select 1 from public.profiles where id=u and account_status='active')
    or not exists(select 1 from auth.users where id=u and email_confirmed_at is not null) then
    raise exception 'Accès aux paramètres OVR Club refusé.' using errcode='42501';
  end if;
  if p_lock then
    select id into b from public.businesses where owner_id=u and status<>'suspended' for share;
  else
    select id into b from public.businesses where owner_id=u and status<>'suspended';
  end if;
  -- Business closure and this write cannot proceed simultaneously: closure locks the same business.
  if b is null or not coalesce(public.owns_business(b),false) then
    raise exception 'Accès aux paramètres OVR Club refusé.' using errcode='42501';
  end if;
  return b;
end $$;

create function public.ovrclub_get_private_company_settings()
returns jsonb language plpgsql security definer set search_path='' as $$
declare b uuid:=ovrclub_company_private.context_id(false); v ovrclub_company_private.settings; a jsonb;
begin
  select * into v from ovrclub_company_private.settings where business_id=b;
  select answers into a from public.professional_onboarding where user_id=auth.uid() and business_id=b;
  return jsonb_build_object('activity',coalesce(v.activity,jsonb_build_object(
    'sector',nullif(left(btrim(a->>'sector'),160),''),
    'workforce',nullif(left(btrim(a->>'workforce'),80),''),
    'service_areas',nullif(left(btrim(a->>'service_areas'),350),''),
    'description',null
  )), 'activity_prefilled',v.activity is null and a is not null,
  'tax',coalesce(v.tax,jsonb_build_object('tax_country',null,'vat_number',null,'tax_regime',null)),
  'questionnaire',coalesce((
    select jsonb_object_agg(key,value)
    from jsonb_each(coalesce(a,'{}'::jsonb))
    where key in ('monthly_events','event_types','services','event_attendance','usage_frequency',
      'current_provider','use_cases','monthly_budget','start_timing','advisor_contact','special_needs',
      'sector_details','workforce_details','monthly_events_details','event_types_details','services_details',
      'event_attendance_details','service_areas_details','usage_frequency_details','current_provider_details',
      'use_cases_details','monthly_budget_details','start_timing_details','advisor_contact_details','special_needs_details')
    and (jsonb_typeof(value)='array' or (jsonb_typeof(value)='string' and btrim(value#>>'{}')<>''))
  ),'{}'::jsonb));
end $$;

create function public.ovrclub_save_private_company_settings(p_section text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b uuid:=ovrclub_company_private.context_id(true); k text; v jsonb; info jsonb:='{}'::jsonb;
  s text; maxlen integer; keys text[];
begin
  keys := case p_section when 'activity' then array['sector','workforce','service_areas','description']
    when 'tax' then array['tax_country','vat_number','tax_regime'] else null end;
  if keys is null or p_data is null or jsonb_typeof(p_data)<>'object' or octet_length(p_data::text)>10000
    or exists(select 1 from jsonb_object_keys(p_data) x(k) where not (x.k=any(keys))) then
    raise exception 'Informations de paramètres invalides.' using errcode='22023';
  end if;
  foreach k in array keys loop
    v:=p_data->k;
    if v is not null and jsonb_typeof(v) not in ('string','null') then raise exception 'Type de champ invalide.' using errcode='22023'; end if;
    s:=nullif(btrim(p_data->>k),'');
    maxlen:=case k when 'sector' then 160 when 'workforce' then 80 when 'service_areas' then 350 when 'description' then 1600
       when 'tax_country' then 100 when 'vat_number' then 40 else 160 end;
    if length(s)>maxlen then raise exception 'Un champ est trop long.' using errcode='22023'; end if;
    if k='vat_number' and s is not null then
      s:=upper(regexp_replace(s,'[[:space:]]+','','g'));
      if s !~ '^[A-Z0-9][A-Z0-9.-]{1,39}$' then raise exception 'Format de numéro fiscal invalide.' using errcode='22023'; end if;
    end if;
    info:=info||jsonb_build_object(k,s);
  end loop;
  if p_section='activity' then
    insert into ovrclub_company_private.settings(business_id,activity) values(b,info)
      on conflict (business_id) do update set activity=excluded.activity,updated_at=now();
  else
    insert into ovrclub_company_private.settings(business_id,tax) values(b,info)
      on conflict (business_id) do update set tax=excluded.tax,updated_at=now();
  end if;
  return info;
end $$;

revoke all on function ovrclub_company_private.context_id(boolean) from public,anon,authenticated;
revoke all on function public.ovrclub_get_private_company_settings(),public.ovrclub_save_private_company_settings(text,jsonb) from public,anon,authenticated;
grant execute on function public.ovrclub_get_private_company_settings(),public.ovrclub_save_private_company_settings(text,jsonb) to authenticated;
create table public.professional_brand_preferences (
 business_id uuid primary key references public.businesses(id) on delete cascade,
 display_name text not null default '' check (char_length(display_name)<=60 and display_name=btrim(display_name) and display_name !~ '[[:cntrl:]]'),
 accent text not null default 'gold' check (accent in ('gold','blue','green','purple'))
);
alter table public.professional_brand_preferences enable row level security;
revoke all on public.professional_brand_preferences from public, anon, authenticated;
grant select,insert,update on public.professional_brand_preferences to authenticated;
create policy club_branding_owner_isolation on public.professional_brand_preferences for all to authenticated
using (
 (select public.ovr_professional_aal_satisfied())
 and (select public.ovrclub_is_current_access_closed()) is false
 and exists (select 1 from public.user_roles r where r.role='professional' and r.user_id=(select auth.uid()))
 and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.account_status='active')
 and exists (select 1 from public.businesses b where b.id=professional_brand_preferences.business_id and b.owner_id=(select auth.uid()) and b.status<>'suspended')
)
with check (
 (select public.ovr_professional_aal_satisfied())
 and (select public.ovrclub_is_current_access_closed()) is false
 and exists (select 1 from public.user_roles r where r.role='professional' and r.user_id=(select auth.uid()))
 and exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.account_status='active')
 and exists (select 1 from public.businesses b where b.id=professional_brand_preferences.business_id and b.owner_id=(select auth.uid()) and b.status<>'suspended')
);
commit;
