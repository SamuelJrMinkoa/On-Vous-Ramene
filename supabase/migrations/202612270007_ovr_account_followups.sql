-- Additional account follow-up inbox. No existing account, request or status is changed.
begin;

create table public.ovr_followup_requests (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('personal','professional','driver')),
  target_user_id uuid not null references auth.users(id) on delete cascade,
  business_id uuid references public.businesses(id) on delete cascade,
  requested_by uuid references auth.users(id) on delete set null,
  title text not null check (char_length(title) between 3 and 120),
  message text not null check (char_length(message) between 3 and 2000),
  require_document boolean not null,
  require_confirmation boolean not null,
  status text not null default 'requested' check (status in ('requested','submitted','cancelled')),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  document_path text unique,
  document_name text,
  document_content_type text,
  document_size integer check (document_size between 1 and 10485760),
  check ((scope = 'professional') = (business_id is not null)),
  check (require_document or require_confirmation)
);
create index ovr_followup_target_inbox_idx on public.ovr_followup_requests(target_user_id,scope,status,created_at);
create index ovr_followup_business_inbox_idx on public.ovr_followup_requests(business_id,created_at desc) where business_id is not null;
alter table public.ovr_followup_requests enable row level security;
revoke all on public.ovr_followup_requests from public,anon,authenticated;
grant select on public.ovr_followup_requests to authenticated;

create function public.ovr_followup_is_eligible(p_scope text,p_target uuid,p_business uuid)
returns boolean language sql stable security definer set search_path=''
as $$
  select case p_scope
    when 'personal' then p_business is null and exists (
      select 1 from public.user_roles r join public.profiles p on p.id=r.user_id
      where r.user_id=p_target and r.role='customer' and p.account_status='active')
    when 'professional' then exists (
      select 1 from public.businesses b join public.user_roles r on r.user_id=b.owner_id
      join public.profiles p on p.id=b.owner_id
      where b.id=p_business and b.owner_id=p_target and r.role='professional'
      and p.account_status='active' and b.status not in ('suspended','rejected'))
    when 'driver' then p_business is null and exists (
      select 1 from public.ovr_driver_profiles d
      where d.user_id=p_target and d.state in ('active','pending'))
    else false
  end;
$$;
revoke all on function public.ovr_followup_is_eligible(text,uuid,uuid) from public,anon,authenticated;

create function public.ovr_followup_member_allowed(p_target uuid,p_scope text,p_business uuid)
returns boolean language sql stable security definer set search_path=''
as $$
  select p_target=(select auth.uid()) and public.ovr_followup_is_eligible(p_scope,p_target,p_business)
    and (p_scope<>'professional' or public.ovr_professional_aal_satisfied());
$$;
revoke all on function public.ovr_followup_member_allowed(uuid,text,uuid) from public,anon;
grant execute on function public.ovr_followup_member_allowed(uuid,text,uuid) to authenticated;

create policy ovr_followup_request_read on public.ovr_followup_requests for select to authenticated
using ((select public.is_ovr_admin()) or public.ovr_followup_member_allowed(target_user_id,scope,business_id));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('ovr-followup-documents','ovr-followup-documents',false,10485760,
  array['application/pdf','image/jpeg','image/png','image/webp']);

create function public.ovr_followup_can_upload(p_name text)
returns boolean language sql stable security definer set search_path=''
as $$
  select exists (
    select 1 from public.ovr_followup_requests r
    where r.target_user_id=(select auth.uid()) and r.status='requested' and r.require_document
      and p_name ~ ('^'||r.target_user_id::text||'/'||r.id::text||'/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](pdf|jpg|png|webp)$')
      and public.ovr_followup_member_allowed(r.target_user_id,r.scope,r.business_id)
      and (select count(*) from storage.objects o
           where o.bucket_id='ovr-followup-documents'
           and o.name like r.target_user_id::text||'/'||r.id::text||'/%')<4
  );
$$;
revoke all on function public.ovr_followup_can_upload(text) from public,anon;
grant execute on function public.ovr_followup_can_upload(text) to authenticated;

create policy ovr_followup_owner_upload on storage.objects for insert to authenticated
with check (bucket_id='ovr-followup-documents' and public.ovr_followup_can_upload(name));
create function public.ovr_followup_can_download(p_name text)
returns boolean language sql stable security definer set search_path=''
as $$
  select coalesce(public.is_ovr_admin(),false) and exists (
    select 1 from public.ovr_followup_requests r where r.document_path=p_name and r.status='submitted'
  );
$$;
revoke all on function public.ovr_followup_can_download(text) from public,anon;
grant execute on function public.ovr_followup_can_download(text) to authenticated;

create policy ovr_followup_admin_download on storage.objects for select to authenticated
using (bucket_id='ovr-followup-documents' and public.ovr_followup_can_download(name));

-- Defensive guards do not change access to previously configured buckets.
create policy ovr_followup_upload_guard on storage.objects as restrictive for insert to authenticated
with check (bucket_id<>'ovr-followup-documents' or public.ovr_followup_can_upload(name));
create policy ovr_followup_download_guard on storage.objects as restrictive for select to authenticated
using (bucket_id<>'ovr-followup-documents' or public.ovr_followup_can_download(name));
create policy ovr_followup_no_anon_upload on storage.objects as restrictive for insert to anon
with check (bucket_id<>'ovr-followup-documents');
create policy ovr_followup_no_anon_download on storage.objects as restrictive for select to anon
using (bucket_id<>'ovr-followup-documents');
create policy ovr_followup_update_guard on storage.objects as restrictive for update to public
using (bucket_id<>'ovr-followup-documents') with check (bucket_id<>'ovr-followup-documents');
create policy ovr_followup_delete_guard on storage.objects as restrictive for delete to public
using (bucket_id<>'ovr-followup-documents');

create function public.ovr_followup_create(
  p_scope text,p_target_user_id uuid,p_business_id uuid,p_title text,p_message text,
  p_require_document boolean,p_require_confirmation boolean
) returns public.ovr_followup_requests language plpgsql security definer set search_path=''
as $$
declare saved public.ovr_followup_requests;
begin
  if auth.uid() is null or not coalesce(public.is_ovr_admin(),false) then
    raise exception 'Administrator access required.' using errcode='42501';
  end if;
  if not coalesce(public.ovr_followup_is_eligible(p_scope,p_target_user_id,p_business_id),false) then
    raise exception 'Account not eligible for this portal.' using errcode='22023';
  end if;
  if not coalesce(p_require_document or p_require_confirmation,false) or
     coalesce(char_length(btrim(p_title)),0) not between 3 and 120 or
     coalesce(char_length(btrim(p_message)),0) not between 3 and 2000 then
    raise exception 'Required request fields are missing or invalid.' using errcode='22023';
  end if;
  -- Serialize creation per recipient; avoid a mistakenly queued succession of modal screens.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_target_user_id::text,457440));
  if (select count(*) from public.ovr_followup_requests r where r.target_user_id=p_target_user_id
      and r.scope=p_scope and r.status='requested')>=8 then
    raise exception 'Too many open requests.' using errcode='22023';
  end if;
  insert into public.ovr_followup_requests(scope,target_user_id,business_id,requested_by,title,message,
    require_document,require_confirmation)
  values (p_scope,p_target_user_id,p_business_id,auth.uid(),btrim(p_title),btrim(p_message),
    coalesce(p_require_document,false),coalesce(p_require_confirmation,false))
  returning * into saved;
  return saved;
end;
$$;

create function public.ovr_followup_submit(
  p_request_id uuid,p_confirmed boolean,p_storage_path text,p_original_name text
) returns public.ovr_followup_requests language plpgsql security definer set search_path=''
as $$
declare
  actor uuid := auth.uid();
  req public.ovr_followup_requests;
  saved public.ovr_followup_requests;
  file_meta jsonb;
  mime text;
  bytes integer;
  suffix text;
begin
  select * into req from public.ovr_followup_requests r where r.id=p_request_id and r.target_user_id=actor for update;
  if not found or not coalesce(public.ovr_followup_member_allowed(req.target_user_id,req.scope,req.business_id),false) then
    raise exception 'Request not found or access denied.' using errcode='42501';
  end if;
  if req.status='submitted' then return req; end if;
  if req.status<>'requested' then raise exception 'This request is no longer open.' using errcode='22023'; end if;
  if req.require_confirmation and not coalesce(p_confirmed,false) then
    raise exception 'Confirmation is required.' using errcode='22023';
  end if;
  if req.require_document then
    if p_storage_path is null or p_storage_path !~ ('^'||actor::text||'/'||req.id::text||'/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](pdf|jpg|png|webp)$')
      or coalesce(char_length(btrim(p_original_name)),0) not between 1 and 240 then
      raise exception 'Document is required.' using errcode='22023';
    end if;
    select o.metadata into file_meta from storage.objects o
    where o.bucket_id='ovr-followup-documents' and o.name=p_storage_path and o.owner_id=actor::text;
    if not found then raise exception 'Uploaded document not found.' using errcode='22023'; end if;
    mime := lower(file_meta->>'mimetype');
    suffix := split_part(p_storage_path,'.',2);
    if mime is distinct from (case suffix when 'pdf' then 'application/pdf' when 'jpg' then 'image/jpeg'
      when 'png' then 'image/png' when 'webp' then 'image/webp' end)
      or coalesce(file_meta->>'size','') !~ '^[0-9]{1,8}$' then
      raise exception 'Invalid file type or size.' using errcode='22023';
    end if;
    bytes := (file_meta->>'size')::integer;
    if bytes not between 1 and 10485760 then raise exception 'Invalid file size.' using errcode='22023'; end if;
  elsif p_storage_path is not null then
    raise exception 'This request does not accept a document.' using errcode='22023';
  end if;
  update public.ovr_followup_requests r set status='submitted',submitted_at=now(),
    confirmed_at=case when req.require_confirmation then now() end,
    document_path=case when req.require_document then p_storage_path end,
    document_name=case when req.require_document then btrim(p_original_name) end,
    document_content_type=mime,document_size=bytes
  where r.id=req.id returning * into saved;
  return saved;
end;
$$;

create function public.ovr_followup_cancel(p_request_id uuid)
returns public.ovr_followup_requests language plpgsql security definer set search_path=''
as $$
declare saved public.ovr_followup_requests;
begin
  if auth.uid() is null or not coalesce(public.is_ovr_admin(),false) then
    raise exception 'Administrator access required.' using errcode='42501';
  end if;
  update public.ovr_followup_requests r set status='cancelled',cancelled_at=now()
  where r.id=p_request_id and r.status='requested' returning * into saved;
  if not found then raise exception 'No open request found.' using errcode='22023'; end if;
  return saved;
end;
$$;

revoke all on function public.ovr_followup_create(text,uuid,uuid,text,text,boolean,boolean),
  public.ovr_followup_submit(uuid,boolean,text,text),public.ovr_followup_cancel(uuid) from public,anon;
grant execute on function public.ovr_followup_create(text,uuid,uuid,text,text,boolean,boolean),
  public.ovr_followup_submit(uuid,boolean,text,text),public.ovr_followup_cancel(uuid) to authenticated;
-- Keep the realtime payload minimal; clients re-read the message through RLS.
do $rt$
begin
 if exists (select 1 from pg_catalog.pg_publication p where p.pubname='supabase_realtime' and not p.puballtables)
    and not exists (select 1 from pg_catalog.pg_publication_tables p where p.pubname='supabase_realtime'
      and p.schemaname='public' and p.tablename='ovr_followup_requests') then
  execute 'alter publication supabase_realtime add table public.ovr_followup_requests (id, target_user_id, scope, status)';
 end if;
end;
$rt$;
notify pgrst,'reload schema';
commit;
