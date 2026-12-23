begin;
alter table public.ovr_driver_profiles add column onboarding_preferences jsonb
 check (onboarding_preferences is null or jsonb_typeof(onboarding_preferences)='object');
create function public.ovr_driver_submit_onboarding(
 p_code text default null,p_first_name text default null,p_last_name text default null,p_preferences jsonb default null
) returns boolean language plpgsql security definer set search_path='' as $$
declare v_id uuid:=auth.uid(); k text; v_items jsonb; v_choices text[]; v_allowed text[];
begin
 if v_id is null or not coalesce(public.ovr_driver_secret_unlocked(),false) then return false; end if;
 if exists(select 1 from public.ovr_driver_profiles p where p.user_id=v_id) then
   return public.ovr_driver_submit_photo();
 end if;
 if jsonb_typeof(p_preferences) is distinct from 'object' or p_preferences-array['missions','days','periods','on_call','area','mobility_interest','address'] <> '{}'::jsonb or jsonb_typeof(p_preferences->'on_call') is distinct from 'boolean' or jsonb_typeof(p_preferences->'mobility_interest') is distinct from 'boolean' or jsonb_typeof(p_preferences->'area') is distinct from 'string' or char_length(btrim(p_preferences->>'area')) not between 2 and 160 then return false; end if;
 if jsonb_typeof(p_preferences->'address') is distinct from 'object' then return false; end if;
 if (p_preferences->'address')-array['street','city','postal_code'] <> '{}'::jsonb then return false; end if;
 if jsonb_typeof(p_preferences->'address'->'street') is distinct from 'string' or char_length(btrim(p_preferences->'address'->>'street')) not between 2 and 160
 or jsonb_typeof(p_preferences->'address'->'city') is distinct from 'string' or char_length(btrim(p_preferences->'address'->>'city')) not between 2 and 100
 or jsonb_typeof(p_preferences->'address'->'postal_code') is distinct from 'string' or char_length(btrim(p_preferences->'address'->>'postal_code')) not between 2 and 12 then return false; end if;
 foreach k in array array['missions','days','periods'] loop
   v_items:=p_preferences->k;
   if jsonb_typeof(v_items) is distinct from 'array' then return false; end if;
   v_allowed:=case k when 'missions' then array['with_customer','vehicle_only']
    when 'days' then array['mon','tue','wed','thu','fri','sat','sun'] else array['morning','afternoon','evening','night'] end;
   if jsonb_array_length(v_items) not between 1 and cardinality(v_allowed) then return false; end if;
   if exists(select 1 from jsonb_array_elements(v_items) i where jsonb_typeof(i) <> 'string') then return false; end if;
   select array_agg(value order by ordinal) into v_choices from jsonb_array_elements_text(v_items) with ordinality as i(value,ordinal);
   if not (v_choices<@v_allowed) or cardinality(v_choices)<>(select count(distinct value) from unnest(v_choices) as u(value)) then return false; end if;
 end loop;
 if not public.ovr_driver_submit_photo(p_code,p_first_name,p_last_name) then return false; end if;
 update public.ovr_driver_profiles set onboarding_preferences=p_preferences where user_id=v_id;
 return found;
end $$;
create function public.ovr_driver_admin_profile_list() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(d)) from (
   select p.user_id,p.first_name,p.last_name,u.email,p.state,p.photo_status,p.photo_reason,p.created_at,p.onboarding_preferences
   from public.ovr_driver_profiles p join auth.users u on u.id=p.user_id
   order by (p.photo_status='pending') desc nulls last,p.created_at desc limit 250
 ) d),'[]'::jsonb);
end $$;
revoke all on function public.ovr_driver_submit_photo(text,text,text) from authenticated;
revoke all on function public.ovr_driver_submit_onboarding(text,text,text,jsonb),public.ovr_driver_admin_profile_list() from public,anon,authenticated;
grant execute on function public.ovr_driver_submit_onboarding(text,text,text,jsonb),public.ovr_driver_admin_profile_list() to authenticated;
commit;