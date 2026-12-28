-- Reuse questionnaire answers in the owner's profile and booking, without a bulk backfill.
begin;
alter table public.customer_preferences add column questionnaire_profile_sync jsonb not null default '{}'::jsonb;

create function public.myovr_reuse_questionnaire_profile(
  p_refresh_vehicle boolean default false, p_refresh_home boolean default false,
  p_latitude double precision default null, p_longitude double precision default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  saved_answers jsonb;
  sync_state jsonb;
  initial_sync_state jsonb;
  vehicle_answer jsonb;
  make_name text;
  model_name text;
  color_name text;
  raw_year text;
  build_year smallint;
  gearbox text;
  matched_vehicle uuid;
  answer_home text;
  active_home text;
  synced_lat double precision;
  synced_lon double precision;
begin
  if owner_id is null or not exists (
    select 1 from public.user_roles where user_id=owner_id and role='customer'
  ) then raise exception 'Un compte myOVR est requis.' using errcode='42501'; end if;

  select p.onboarding_answers,p.questionnaire_profile_sync
  into saved_answers,sync_state
  from public.customer_preferences p where p.user_id=owner_id for update;
  if not found then return '{}'::jsonb; end if;
  initial_sync_state := sync_state;

  vehicle_answer := saved_answers->'vehicle_info';
  if jsonb_typeof(vehicle_answer)='object'
      and (coalesce(p_refresh_vehicle,false) or not (sync_state ? 'vehicle')) then
    make_name := left(btrim(coalesce(vehicle_answer->>'make','')),60);
    model_name := left(btrim(coalesce(vehicle_answer->>'model','')),60);
    color_name := left(btrim(coalesce(vehicle_answer->>'color','')),40);
    raw_year := btrim(coalesce(vehicle_answer->>'year',''));
    if raw_year ~ '^[0-9]{4}$' then
      if raw_year::integer between 1950 and 2100 then build_year := raw_year::smallint; end if;
    end if;
    gearbox := case lower(btrim(coalesce(vehicle_answer->>'transmission','')))
      when 'manuelle' then 'manual' when 'manuel' then 'manual' when 'manual' then 'manual'
      when 'automatique' then 'automatic' when 'automatic' then 'automatic' else null end;

    if make_name<>'' or model_name<>'' then
      -- A compatible existing record already serves the booking; never overwrite it.
      select v.id into matched_vehicle from public.customer_vehicles v
      where v.user_id=owner_id
        and (make_name='' or lower(btrim(v.make))=lower(make_name))
        and (model_name='' or v.model='' or lower(btrim(v.model))=lower(model_name))
        and (build_year is null or v.year is null or v.year=build_year)
        and (color_name='' or v.color='' or lower(btrim(v.color))=lower(color_name))
        and (gearbox is null or v.transmission is null or v.transmission=gearbox)
      order by v.created_at asc limit 1;
      if matched_vehicle is null then
        insert into public.customer_vehicles(user_id,label,make,model,year,color,transmission)
        values(owner_id,'Mon véhicule',make_name,model_name,build_year,color_name,gearbox)
        returning id into matched_vehicle;
      end if;
      sync_state := sync_state || '{"vehicle":true}'::jsonb;
    end if;
  end if;

  select p.home_address into active_home from public.profiles p where p.id=owner_id;
  if jsonb_typeof(saved_answers->'home_address')='string' then
    answer_home := btrim(saved_answers->>'home_address');
  end if;
  if char_length(answer_home) between 3 and 300
      and (coalesce(p_refresh_home,false) or not (sync_state ? 'home')) then
    -- First-time reconciliation fills an empty domicile only. A newly submitted explicit answer
    -- can change it, but never replaces or removes a different saved favourite.
    if coalesce(p_refresh_home,false) or nullif(btrim(active_home),'') is null then
      if active_home is distinct from answer_home then
        update public.profiles p set home_address=answer_home
        where p.id=owner_id and p.home_address is not distinct from active_home
        returning p.home_address into active_home;
        if not found then
          select p.home_address into active_home from public.profiles p where p.id=owner_id;
        end if;
      end if;
    end if;
    if lower(btrim(active_home))=lower(answer_home) then
      if p_latitude between -90 and 90 and p_longitude between -180 and 180 then
        synced_lat:=p_latitude; synced_lon:=p_longitude;
      end if;
      if not exists (
        select 1 from public.customer_favorite_addresses a
        where a.user_id=owner_id and a.category='home' and lower(btrim(a.address))=lower(answer_home)
      ) then
        insert into public.customer_favorite_addresses(user_id,label,category,address,latitude,longitude)
        values(owner_id,'Mon domicile','home',answer_home,synced_lat,synced_lon);
      end if;
    end if;
    sync_state := sync_state || '{"home":true}'::jsonb;
  end if;

  if sync_state is distinct from initial_sync_state then
    update public.customer_preferences p set questionnaire_profile_sync=sync_state where p.user_id=owner_id;
  end if;
  return jsonb_build_object('vehicle_id',matched_vehicle,'home_address',active_home);
end;
$$;
revoke all on function public.myovr_reuse_questionnaire_profile(boolean,boolean,double precision,double precision) from public,anon;
grant execute on function public.myovr_reuse_questionnaire_profile(boolean,boolean,double precision,double precision) to authenticated;
commit;
notify pgrst,'reload schema';
