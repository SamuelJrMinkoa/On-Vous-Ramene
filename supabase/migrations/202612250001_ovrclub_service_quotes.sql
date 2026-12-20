-- OVR Club: versioned HT price book, protected service requests and immutable quote snapshots.
-- Does not enable payment collection and does not change existing requests.

create table if not exists public.ovrclub_tariff_versions (
  id uuid primary key default gen_random_uuid(),
  version_number integer not null unique,
  effective_from date not null,
  created_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  note text not null default ''
);

create table if not exists public.ovrclub_tariff_items (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.ovrclub_tariff_versions(id) on delete restrict,
  tariff_key text not null,
  category text not null check (category in ('staff_package','ride_duration')),
  label text not null,
  min_value integer not null check (min_value >= 0),
  max_value integer not null check (max_value >= min_value),
  amount_ht_cents integer not null check (amount_ht_cents >= 0),
  unit text not null,
  unique(version_id, tariff_key)
);

create table if not exists public.professional_quotes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique references public.event_requests(id) on delete restrict,
  business_id uuid not null references public.businesses(id) on delete restrict,
  tariff_version_id uuid references public.ovrclub_tariff_versions(id) on delete restrict,
  quote_number text not null unique,
  quote_kind text not null check (quote_kind in ('preliminary_estimate','custom_quote_required')),
  status text not null default 'awaiting_ovr_review' check (status in ('awaiting_ovr_review','estimate_available','issued','accepted','declined','expired','superseded')),
  fixed_ht_cents integer not null default 0 check (fixed_ht_cents >= 0),
  variable_ht_cents integer not null default 0 check (variable_ht_cents >= 0),
  company_variable_ht_cents integer not null default 0 check (company_variable_ht_cents >= 0),
  subtotal_ht_cents integer not null default 0 check (subtotal_ht_cents >= 0),
  vat_rate_basis_points integer,
  vat_ht_cents integer,
  total_ttc_cents integer,
  snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(snapshot) = 'object'),
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  check ((vat_rate_basis_points is null and vat_ht_cents is null and total_ttc_cents is null) or
         (vat_rate_basis_points between 0 and 10000 and vat_ht_cents >= 0 and total_ttc_cents = subtotal_ht_cents + vat_ht_cents))
);

alter table public.event_requests
  add column if not exists service_codes text[] not null default '{}',
  add column if not exists requested_driver_count integer,
  add column if not exists funding_model text not null default 'not_selected',
  add column if not exists funding_config jsonb not null default '{}'::jsonb,
  add column if not exists ride_counts jsonb not null default '{}'::jsonb,
  add column if not exists quote_note text not null default '';

create index if not exists professional_quotes_business_created_idx on public.professional_quotes(business_id, created_at desc);
create index if not exists ovrclub_tariff_items_version_idx on public.ovrclub_tariff_items(version_id, category);

alter table public.ovrclub_tariff_versions enable row level security;
alter table public.ovrclub_tariff_items enable row level security;
alter table public.professional_quotes enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='ovrclub_tariff_versions' and policyname='ovrclub tariffs visible to approved professionals and admins') then
    create policy "ovrclub tariffs visible to approved professionals and admins" on public.ovrclub_tariff_versions
      for select to authenticated using ((select public.is_ovr_admin()) or (
        (select public.ovr_professional_aal_satisfied()) and exists(select 1 from public.user_roles r where r.user_id=(select auth.uid()) and r.role='professional')
        and exists(select 1 from public.businesses b where b.owner_id=(select auth.uid()) and b.status='approved')
      ));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='ovrclub_tariff_items' and policyname='ovrclub tariff items visible to approved professionals and admins') then
    create policy "ovrclub tariff items visible to approved professionals and admins" on public.ovrclub_tariff_items
      for select to authenticated using ((select public.is_ovr_admin()) or (
        (select public.ovr_professional_aal_satisfied()) and exists(select 1 from public.user_roles r where r.user_id=(select auth.uid()) and r.role='professional')
        and exists(select 1 from public.businesses b where b.owner_id=(select auth.uid()) and b.status='approved')
      ));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='professional_quotes' and policyname='professional quotes visible to owner or admin') then
    create policy "professional quotes visible to owner or admin" on public.professional_quotes
      for select to authenticated using ((select public.is_ovr_admin()) or (
        business_id in (select b.id from public.businesses b where b.owner_id=(select auth.uid()))
        and exists(select 1 from public.user_roles r where r.user_id=(select auth.uid()) and r.role='professional')
        and (select public.ovr_professional_aal_satisfied())
      ));
  end if;
end $$;

revoke all on public.ovrclub_tariff_versions, public.ovrclub_tariff_items, public.professional_quotes from anon, authenticated;
grant select on public.ovrclub_tariff_versions, public.ovrclub_tariff_items, public.professional_quotes to authenticated;

-- Seed the initial OVR Club rate version exactly from the supplied specification.
do $$
declare v_id uuid;
begin
  select id into v_id from public.ovrclub_tariff_versions where version_number=1;
  if v_id is null then
    insert into public.ovrclub_tariff_versions(version_number,effective_from,note)
    values(1,current_date,'Grille initiale OVR Club — montants HT fournis par OVR') returning id into v_id;
    insert into public.ovrclub_tariff_items(version_id,tariff_key,category,label,min_value,max_value,amount_ht_cents,unit) values
      (v_id,'staff_2','staff_package','2 chauffeurs · 4 heures',2,2,24900,'forfait'),
      (v_id,'staff_3','staff_package','3 chauffeurs · 4 heures',3,3,39900,'forfait'),
      (v_id,'staff_4','staff_package','4 chauffeurs · 4 heures',4,4,49900,'forfait'),
      (v_id,'staff_5','staff_package','5 chauffeurs · 4 heures',5,5,59900,'forfait'),
      (v_id,'ride_lt15','ride_duration','Moins de 15 minutes',0,14,1990,'course'),
      (v_id,'ride_15_19','ride_duration','15 à moins de 20 minutes',15,19,2490,'course'),
      (v_id,'ride_20_29','ride_duration','20 à moins de 30 minutes',20,29,3490,'course'),
      (v_id,'ride_30_40','ride_duration','30 à 40 minutes incluses',30,40,3900,'course'),
      (v_id,'ride_gt40','ride_duration','Plus de 40 minutes',41,1440,6900,'course');
  end if;
end $$;

create or replace function public.admin_create_ovrclub_tariff_version(
  effective_date date, package_rates jsonb, ride_rates jsonb, version_note text default ''
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  version_id uuid;
  next_version integer;
  item jsonb;
  expected_package text[] := array['staff_2','staff_3','staff_4','staff_5'];
  expected_rides text[] := array['ride_lt15','ride_15_19','ride_20_29','ride_30_40','ride_gt40'];
begin
  if actor is null or not public.is_ovr_admin() then raise exception 'Administrator access required.' using errcode='42501'; end if;
  if effective_date is null or effective_date < current_date then raise exception 'La date d’effet doit être aujourd’hui ou ultérieure.' using errcode='22023'; end if;
  if jsonb_typeof(package_rates) <> 'array' or jsonb_typeof(ride_rates) <> 'array'
    or jsonb_array_length(package_rates) <> 4 or jsonb_array_length(ride_rates) <> 5 then
    raise exception 'La grille doit contenir les quatre forfaits et les cinq paliers de course.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements(package_rates) x where not (x->>'key'=any(expected_package)) or coalesce((x->>'amount_ht_cents')::integer,-1)<0)
    or exists(select 1 from jsonb_array_elements(ride_rates) x where not (x->>'key'=any(expected_rides)) or coalesce((x->>'amount_ht_cents')::integer,-1)<0) then
    raise exception 'La grille contient un palier ou un montant invalide.' using errcode='22023';
  end if;
  if (select count(distinct x->>'key') from jsonb_array_elements(package_rates) x) <> 4
    or (select count(distinct x->>'key') from jsonb_array_elements(ride_rates) x) <> 5 then
    raise exception 'Chaque palier doit apparaître une seule fois.' using errcode='22023';
  end if;
  select coalesce(max(version_number),0)+1 into next_version from public.ovrclub_tariff_versions;
  insert into public.ovrclub_tariff_versions(version_number,effective_from,created_by,note)
  values(next_version,effective_date,actor,coalesce(left(trim(version_note),500),'')) returning id into version_id;
  for item in select value from jsonb_array_elements(package_rates) loop
    insert into public.ovrclub_tariff_items(version_id,tariff_key,category,label,min_value,max_value,amount_ht_cents,unit)
    select version_id,item->>'key','staff_package',case item->>'key' when 'staff_2' then '2 chauffeurs · 4 heures' when 'staff_3' then '3 chauffeurs · 4 heures' when 'staff_4' then '4 chauffeurs · 4 heures' else '5 chauffeurs · 4 heures' end,
      case item->>'key' when 'staff_2' then 2 when 'staff_3' then 3 when 'staff_4' then 4 else 5 end,
      case item->>'key' when 'staff_2' then 2 when 'staff_3' then 3 when 'staff_4' then 4 else 5 end,
      (item->>'amount_ht_cents')::integer,'forfait';
  end loop;
  for item in select value from jsonb_array_elements(ride_rates) loop
    insert into public.ovrclub_tariff_items(version_id,tariff_key,category,label,min_value,max_value,amount_ht_cents,unit)
    select version_id,item->>'key','ride_duration',case item->>'key' when 'ride_lt15' then 'Moins de 15 minutes' when 'ride_15_19' then '15 à moins de 20 minutes' when 'ride_20_29' then '20 à moins de 30 minutes' when 'ride_30_40' then '30 à 40 minutes incluses' else 'Plus de 40 minutes' end,
      case item->>'key' when 'ride_lt15' then 0 when 'ride_15_19' then 15 when 'ride_20_29' then 20 when 'ride_30_40' then 30 else 41 end,
      case item->>'key' when 'ride_lt15' then 14 when 'ride_15_19' then 19 when 'ride_20_29' then 29 when 'ride_30_40' then 40 else 1440 end,
      (item->>'amount_ht_cents')::integer,'course';
  end loop;
  return version_id;
end $$;

create or replace function public.submit_ovrclub_service_request(request_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  b public.businesses;
  request_id uuid;
  quote_id uuid;
  quote_no text;
  active_version public.ovrclub_tariff_versions;
  driver_count integer;
  service_codes text[];
  funding text;
  fixed_cents integer := 0;
  ride_cents integer := 0;
  company_ride_cents integer := 0;
  subtotal_cents integer := 0;
  ride_lines jsonb := '[]'::jsonb;
  counts jsonb;
  rate public.ovrclub_tariff_items;
  requested_count integer;
  custom_needed boolean := false;
  config jsonb;
  request_row public.event_requests;
begin
  if uid is null or not exists(select 1 from public.user_roles r where r.user_id=uid and r.role='professional') then raise exception 'Compte OVR Club requis.' using errcode='42501'; end if;
  if not public.ovr_professional_aal_satisfied() then raise exception 'AAL2 required.' using errcode='42501'; end if;
  select * into b from public.businesses where owner_id=uid and status='approved' for share;
  if not found then raise exception 'Votre entreprise doit être validée avant de transmettre une demande.' using errcode='42501'; end if;
  if request_data is null or jsonb_typeof(request_data)<>'object' or pg_column_size(request_data)>30000 then raise exception 'Demande invalide.' using errcode='22023'; end if;
  driver_count := nullif(request_data->>'driver_count','')::integer;
  if driver_count is null or driver_count < 2 or driver_count > 100 then raise exception 'Indiquez le nombre de voituriers souhaité.' using errcode='22023'; end if;
  if request_data->'services' is null or jsonb_typeof(request_data->'services') <> 'array' or jsonb_array_length(request_data->'services')=0 then raise exception 'Sélectionnez au moins une prestation.' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements_text(request_data->'services') s(value) where s.value not in ('customer_drive','employee_drive','vehicle_move','shuttle','van','valet_staff','key_vestiaire','custom')) then raise exception 'Prestation non reconnue.' using errcode='22023'; end if;
  select array_agg(distinct value) into service_codes from jsonb_array_elements_text(request_data->'services');
  funding := coalesce(request_data->>'funding_model','');
  if funding not in ('drivers_only','full','partial') then raise exception 'Choisissez la prise en charge souhaitée.' using errcode='22023'; end if;
  config := jsonb_build_object('percent',least(100,greatest(0,coalesce((request_data->>'funding_percent')::integer,0))),
    'fixed_per_beneficiary_cents',greatest(0,coalesce((request_data->>'funding_fixed_cents')::integer,0)),
    'per_course_cap_cents',nullif((request_data->>'funding_course_cap_cents')::integer,0),
    'cap_cents',nullif((request_data->>'funding_cap_cents')::integer,0));
  counts := coalesce(request_data->'ride_counts','{}'::jsonb);
  if jsonb_typeof(counts)<>'object' then raise exception 'Prévision des courses invalide.' using errcode='22023'; end if;
  if exists(select 1 from jsonb_each_text(counts) c where c.key not in ('ride_lt15','ride_15_19','ride_20_29','ride_30_40','ride_gt40') or c.value !~ '^[0-9]{1,4}$' or c.value::integer>5000) then raise exception 'Un volume de courses estimé est invalide.' using errcode='22023'; end if;
  if length(trim(coalesce(request_data->>'event_name',''))) not between 2 and 180 or length(trim(coalesce(request_data->>'venue',''))) not between 2 and 500 then raise exception 'Nom de l’événement ou lieu incomplet.' using errcode='22023'; end if;
  if nullif(request_data->>'event_date','') is null or nullif(request_data->>'start_time','') is null or nullif(request_data->>'event_type','') is null or nullif(request_data->>'contact_name','') is null or nullif(request_data->>'contact_email','') is null then raise exception 'Les informations obligatoires sont incomplètes.' using errcode='22023'; end if;
  if (request_data->>'event_date')::date < current_date then raise exception 'La date de l’événement doit être future.' using errcode='22023'; end if;
  if nullif(request_data->>'participant_count','') is null or nullif(request_data->>'potential_clients','') is null or nullif(request_data->>'potential_drivers','') is null or (request_data->>'participant_count')::integer<0 or (request_data->>'potential_clients')::integer<0 or (request_data->>'potential_drivers')::integer<0 then raise exception 'Les effectifs doivent être positifs.' using errcode='22023'; end if;

  select * into active_version from public.ovrclub_tariff_versions where effective_from<=current_date order by effective_from desc,version_number desc limit 1;
  if not found then raise exception 'Aucune grille OVR Club applicable.' using errcode='P0001'; end if;
  if driver_count>5 or exists(select 1 from unnest(service_codes) s where s in ('shuttle','van','key_vestiaire','custom')) then custom_needed := true; end if;
  if driver_count<=5 then
    select * into rate from public.ovrclub_tariff_items where version_id=active_version.id and tariff_key='staff_'||driver_count;
    if found then fixed_cents:=rate.amount_ht_cents; else custom_needed:=true; end if;
  end if;
  for rate in select i.* from public.ovrclub_tariff_items i where i.version_id=active_version.id and i.category='ride_duration' order by i.min_value loop
    requested_count:=coalesce((counts->>rate.tariff_key)::integer,0);
    if requested_count>0 then
      ride_cents:=ride_cents+requested_count*rate.amount_ht_cents;
      ride_lines:=ride_lines||jsonb_build_array(jsonb_build_object('key',rate.tariff_key,'label',rate.label,'count',requested_count,'unit_ht_cents',rate.amount_ht_cents,'line_ht_cents',requested_count*rate.amount_ht_cents));
    end if;
  end loop;
  if funding='full' then company_ride_cents:=ride_cents;
  elsif funding='partial' then
    company_ride_cents:=0;
    for rate in select i.* from public.ovrclub_tariff_items i where i.version_id=active_version.id and i.category='ride_duration' loop
      requested_count:=coalesce((counts->>rate.tariff_key)::integer,0);
      company_ride_cents:=company_ride_cents + requested_count * least(rate.amount_ht_cents,
        coalesce((config->>'per_course_cap_cents')::integer,rate.amount_ht_cents),
        round(rate.amount_ht_cents*(config->>'percent')::numeric/100)::integer + (config->>'fixed_per_beneficiary_cents')::integer);
    end loop;
    if config->>'cap_cents' is not null then company_ride_cents:=least(company_ride_cents,(config->>'cap_cents')::integer); end if;
  end if;
  subtotal_cents:=fixed_cents+case when funding='drivers_only' then 0 else company_ride_cents end;
  insert into public.event_requests(business_id,created_by,request_type,event_name,event_type,event_date,start_time,end_time,venue,participant_count,potential_clients,potential_drivers,additional_info,contact_name,contact_email,contact_phone,service_codes,requested_driver_count,funding_model,funding_config,ride_counts,quote_note)
  values(b.id,uid,coalesce(request_data->>'request_type','event'),trim(request_data->>'event_name'),request_data->>'event_type',(request_data->>'event_date')::date,(request_data->>'start_time')::time,nullif(request_data->>'end_time','')::time,trim(request_data->>'venue'),(request_data->>'participant_count')::integer,(request_data->>'potential_clients')::integer,coalesce((request_data->>'potential_drivers')::integer,0),left(coalesce(request_data->>'additional_info',''),5000),trim(request_data->>'contact_name'),trim(request_data->>'contact_email'),coalesce(request_data->>'contact_phone',''),service_codes,driver_count,funding,config,counts,case when custom_needed then 'Devis personnalisé requis pour une prestation non tarifée ou plus de cinq voituriers.' when jsonb_object_length(counts)=0 then 'Les coûts variables restent à préciser lorsque les destinations et durées seront connues.' else '' end)
  returning * into request_row;
  request_id:=request_row.id;
  quote_no:='OVRC-'||to_char(current_date,'YYYYMMDD')||'-'||upper(substr(replace(request_id::text,'-',''),1,8));
  insert into public.professional_quotes(request_id,business_id,tariff_version_id,quote_number,quote_kind,status,fixed_ht_cents,variable_ht_cents,company_variable_ht_cents,subtotal_ht_cents,snapshot,created_by)
  values(request_id,b.id,active_version.id,quote_no,case when custom_needed then 'custom_quote_required' else 'preliminary_estimate' end,case when custom_needed then 'awaiting_ovr_review' else 'estimate_available' end,fixed_cents,ride_cents,company_ride_cents,subtotal_cents,
    jsonb_build_object('version',active_version.version_number,'currency','EUR','tax_note','TVA non calculée : régime fiscal de l’entité facturante à confirmer par OVR.','duration_bands',ride_lines,'service_codes',service_codes,'driver_count',driver_count,'duration_hours',case when driver_count between 2 and 5 then 4 else null end,'funding_model',funding,'funding_config',config,'unknown_destinations',jsonb_object_length(counts)=0 and coalesce((request_data->>'potential_clients')::integer,0)>0,'custom_quote_required',custom_needed),uid)
  returning id into quote_id;
  return jsonb_build_object('request_id',request_id,'quote_id',quote_id,'quote_number',quote_no,'quote_kind',case when custom_needed then 'custom_quote_required' else 'preliminary_estimate' end,'status',case when custom_needed then 'awaiting_ovr_review' else 'estimate_available' end,'fixed_ht_cents',fixed_cents,'variable_ht_cents',ride_cents,'company_variable_ht_cents',company_ride_cents,'subtotal_ht_cents',subtotal_cents,'vat_pending',true,'unknown_destinations',jsonb_object_length(counts)=0 and coalesce((request_data->>'potential_clients')::integer,0)>0);
end $$;

revoke all on function public.admin_create_ovrclub_tariff_version(date,jsonb,jsonb,text) from public,anon;
revoke all on function public.submit_ovrclub_service_request(jsonb) from public,anon;
grant execute on function public.admin_create_ovrclub_tariff_version(date,jsonb,jsonb,text) to authenticated;
grant execute on function public.submit_ovrclub_service_request(jsonb) to authenticated;

do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='professional_quotes') then execute 'alter publication supabase_realtime add table public.professional_quotes'; end if;
  end if;
end $$;
