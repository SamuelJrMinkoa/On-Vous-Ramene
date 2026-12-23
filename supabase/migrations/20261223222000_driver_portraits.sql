begin;
alter table public.ovr_driver_profiles add column photo_status text check (photo_status in ('pending','approved','rejected'));
alter table public.ovr_driver_profiles add column photo_reason text;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('ovr-driver-portraits','ovr-driver-portraits',false,2097152,array['image/jpeg']);
create function public.ovr_driver_can_write_photo() returns boolean language sql stable security definer set search_path=''
as $$
 select exists (select 1 from public.ovr_driver_profiles p where p.user_id=auth.uid() and p.state='pending' and p.photo_status='rejected')
 or (not exists (select 1 from public.ovr_driver_profiles p where p.user_id=auth.uid())
 and exists (select 1 from auth.users u join public.ovr_driver_invitations i on i.email=lower(u.email)
 where u.id=auth.uid() and u.email_confirmed_at is not null and i.claimed_at is null and i.expires_at>now()));
$$;
revoke all on function public.ovr_driver_can_write_photo() from public,anon;
grant execute on function public.ovr_driver_can_write_photo() to authenticated;
create policy ovr_driver_portraits_read on storage.objects for select to authenticated using (
 bucket_id='ovr-driver-portraits' and (name=(select auth.uid())::text||'/portrait.jpg' or (select public.is_ovr_admin())));
create policy ovr_driver_portraits_add on storage.objects for insert to authenticated with check (
 bucket_id='ovr-driver-portraits' and name=(select auth.uid())::text||'/portrait.jpg' and (select public.ovr_driver_can_write_photo()));
create policy ovr_driver_portraits_replace on storage.objects for update to authenticated using (
 bucket_id='ovr-driver-portraits' and name=(select auth.uid())::text||'/portrait.jpg' and (select public.ovr_driver_can_write_photo()))
with check (
 bucket_id='ovr-driver-portraits' and name=(select auth.uid())::text||'/portrait.jpg' and (select public.ovr_driver_can_write_photo()));
revoke all on function public.ovr_driver_profile_activate(text,text,text) from authenticated;
create function public.ovr_driver_submit_photo(p_code text default null,p_first_name text default null,p_last_name text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_id uuid:=auth.uid(); v_email text; v_claimed text;
begin
 if v_id is null or not exists (
   select 1 from storage.objects o where o.bucket_id='ovr-driver-portraits' and o.name=v_id::text||'/portrait.jpg'
     and o.owner_id=v_id::text and o.metadata->>'mimetype'='image/jpeg' and o.metadata->>'size' ~ '^[0-9]{1,8}$'
     and (o.metadata->>'size')::integer between 1 and 2097152
 ) then return false; end if;
 if exists(select 1 from public.ovr_driver_profiles where user_id=v_id) then
   update public.ovr_driver_profiles set photo_status='pending',photo_reason=null
   where user_id=v_id and state='pending' and photo_status='rejected';
   return found;
 end if;
 if p_code is null or p_code !~ '^[0-9A-Fa-f]{32}$' or p_first_name is null or p_last_name is null or
 char_length(btrim(p_first_name)) not between 1 and 80 or char_length(btrim(p_last_name)) not between 1 and 80 then return false; end if;
 select lower(u.email) into v_email from auth.users u where u.id=v_id and u.email_confirmed_at is not null;
 if not found or v_email is null then return false; end if;
 update public.ovr_driver_invitations set claimed_at=now() where email=v_email and digest=extensions.digest(lower(p_code),'sha256')
 and claimed_at is null and expires_at>now() returning email into v_claimed;
 if not found then return false; end if;
 insert into public.ovr_driver_profiles(user_id,first_name,last_name,state,photo_status)
 values(v_id,btrim(p_first_name),btrim(p_last_name),'pending','pending');
 return true;
end $$;
create or replace function public.ovr_driver_profile_self() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('state',d.state,'photo_status',d.photo_status,'photo_reason',d.photo_reason)
 from public.ovr_driver_profiles d where d.user_id=auth.uid();
$$;
create function public.ovr_driver_admin_photo_list() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(d)) from (
 select p.user_id,p.first_name,p.last_name,p.photo_status,p.photo_reason,p.created_at
 from public.ovr_driver_profiles p where p.state='pending' and p.photo_status in ('pending','rejected')
 order by (p.photo_status='pending') desc,p.created_at limit 100) d),'[]'::jsonb);
end $$;
create function public.ovr_driver_admin_photo_review(p_user_id uuid,p_approved boolean,p_reason text default null)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501'; end if;
 if p_approved is null or (not p_approved and (p_reason is null or char_length(btrim(p_reason)) not between 1 and 300)) then return false; end if;
 update public.ovr_driver_profiles set
 state=case when p_approved then 'active' else 'pending' end,
 photo_status=case when p_approved then 'approved' else 'rejected' end,
 photo_reason=case when p_approved then null else btrim(p_reason) end
 where user_id=p_user_id and state='pending' and photo_status='pending';
 return found;
end $$;
revoke all on function public.ovr_driver_submit_photo(text,text,text),public.ovr_driver_admin_photo_list(),public.ovr_driver_admin_photo_review(uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.ovr_driver_submit_photo(text,text,text),public.ovr_driver_admin_photo_list(),public.ovr_driver_admin_photo_review(uuid,boolean,text) to authenticated;
commit;