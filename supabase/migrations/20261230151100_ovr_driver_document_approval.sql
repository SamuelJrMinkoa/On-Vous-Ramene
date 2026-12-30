begin;
create schema if not exists private;
create table private.ovr_driver_documents (
 id uuid primary key default gen_random_uuid(),
 driver_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('license','identity','cv')),
 current_version boolean not null default true,
 status text not null default 'draft' check(status in ('draft','submitted','approved','rejected')),
 storage_bucket text check(storage_bucket in ('ovr-driver-dossier','ovr-followup-documents')),
 storage_path text unique,
 original_name text,
 content_type text,
 file_size integer check(file_size between 1 and 10485760),
 legacy_request_id uuid unique references public.ovr_followup_requests(id) on delete set null,
 created_at timestamptz not null default now(),
 submitted_at timestamptz,
 reviewed_at timestamptz,
 reviewer_id uuid references auth.users(id) on delete set null,
 review_reason text,
 check((status='draft')=(storage_path is null)),
 check((status in ('approved','rejected'))=(reviewed_at is not null))
);
create unique index ovr_driver_documents_current on private.ovr_driver_documents(driver_id,kind) where current_version;
alter table private.ovr_driver_documents enable row level security;
revoke all on private.ovr_driver_documents from public,anon,authenticated,service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('ovr-driver-dossier','ovr-driver-dossier',false,10485760,array['application/pdf','image/jpeg','image/png','image/webp']);

-- Preserve old, genuinely submitted permit objects; never mark them as approved automatically.
insert into private.ovr_driver_documents(driver_id,kind,status,storage_bucket,storage_path,original_name,content_type,file_size,legacy_request_id,submitted_at)
select r.target_user_id,'license','submitted','ovr-followup-documents',r.document_path,r.document_name,r.document_content_type,r.document_size,r.id,r.submitted_at
from public.ovr_followup_requests r join storage.objects o on o.bucket_id='ovr-followup-documents' and o.name=r.document_path and o.owner_id=r.target_user_id::text
where r.purpose='driver_license_onboarding' and r.status='submitted' and r.document_path is not null
on conflict do nothing;

create function private.ovr_driver_documents_capture_legacy() returns trigger
language plpgsql security definer set search_path='' as $fn$
begin
 if new.status='submitted' and new.purpose='driver_license_onboarding' and new.document_path is not null then
  insert into private.ovr_driver_documents(driver_id,kind,status,storage_bucket,storage_path,original_name,content_type,file_size,legacy_request_id,submitted_at)
   select new.target_user_id,'license','submitted','ovr-followup-documents',new.document_path,new.document_name,new.document_content_type,new.document_size,new.id,new.submitted_at
   where exists(select 1 from storage.objects o where o.bucket_id='ovr-followup-documents' and o.name=new.document_path and o.owner_id=new.target_user_id::text)
   on conflict do nothing;
 end if;
 return new;
end $fn$;
revoke all on function private.ovr_driver_documents_capture_legacy() from public,anon,authenticated,service_role;
create trigger ovr_driver_documents_capture_legacy after update of status on public.ovr_followup_requests
for each row when (new.purpose='driver_license_onboarding' and new.status='submitted' and old.status is distinct from new.status)
execute function private.ovr_driver_documents_capture_legacy();

create function private.ovr_driver_documents_owner_allowed() returns boolean
language sql stable security definer set search_path='' as $fn$
 select public.ovr_driver_current_session() is not null and exists(
 select 1 from public.ovr_driver_profiles d join auth.users u on u.id=d.user_id
 where d.user_id=auth.uid() and d.state in ('pending','active','suspended') and d.archived_at is null
 and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
 and (not exists(select 1 from public.ovr_driver_secret_answers a where a.user_id=d.user_id) or public.ovr_driver_secret_unlocked()));
$fn$;
revoke all on function private.ovr_driver_documents_owner_allowed() from public,anon,authenticated,service_role;

create function public.ovr_driver_document_can_upload(p_path text) returns boolean
language sql stable security definer set search_path='' as $fn$
 select private.ovr_driver_documents_owner_allowed() and exists(
 select 1 from private.ovr_driver_documents d where d.driver_id=auth.uid() and d.current_version and d.status='draft'
 and p_path ~ ('^'||d.driver_id::text||'/'||d.id::text||'/document[.](pdf|jpg|png|webp)$')
 and not exists(select 1 from storage.objects o where o.bucket_id='ovr-driver-dossier' and o.name like d.driver_id::text||'/'||d.id::text||'/%'));
$fn$;
create function public.ovr_driver_document_can_download(p_path text) returns boolean
language sql stable security definer set search_path='' as $fn$
 select coalesce(public.is_ovr_admin(),false) and exists(select 1 from private.ovr_driver_documents d where d.current_version and d.status in ('submitted','approved','rejected') and d.storage_bucket='ovr-driver-dossier' and d.storage_path=p_path);
$fn$;
revoke all on function public.ovr_driver_document_can_upload(text),public.ovr_driver_document_can_download(text) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_document_can_upload(text),public.ovr_driver_document_can_download(text) to authenticated;
create policy ovr_driver_doc_upload on storage.objects for insert to authenticated with check(bucket_id='ovr-driver-dossier' and public.ovr_driver_document_can_upload(name));
create policy ovr_driver_doc_upload_guard on storage.objects as restrictive for insert to authenticated with check(bucket_id<>'ovr-driver-dossier' or public.ovr_driver_document_can_upload(name));
create policy ovr_driver_doc_read on storage.objects for select to authenticated using(bucket_id='ovr-driver-dossier' and public.ovr_driver_document_can_download(name));
create policy ovr_driver_doc_read_guard on storage.objects as restrictive for select to authenticated using(bucket_id<>'ovr-driver-dossier' or public.ovr_driver_document_can_download(name));
create policy ovr_driver_doc_no_anon_upload on storage.objects as restrictive for insert to anon with check(bucket_id<>'ovr-driver-dossier');
create policy ovr_driver_doc_no_anon_read on storage.objects as restrictive for select to anon using(bucket_id<>'ovr-driver-dossier');
create policy ovr_driver_doc_no_update on storage.objects as restrictive for update to public using(bucket_id<>'ovr-driver-dossier') with check(bucket_id<>'ovr-driver-dossier');
create policy ovr_driver_doc_no_delete on storage.objects as restrictive for delete to public using(bucket_id<>'ovr-driver-dossier');

create function private.ovr_driver_documents_view(p_driver_id uuid,p_admin boolean) returns jsonb
language sql stable security definer set search_path='' as $fn$
 select jsonb_agg(jsonb_build_object('kind',k.kind,'state',coalesce(d.status,'missing'),'document_id',d.id,
 'submitted_at',d.submitted_at,'reviewed_at',d.reviewed_at,'reason',d.review_reason) ||
 case when p_admin then jsonb_build_object('bucket',d.storage_bucket,'path',d.storage_path,'name',d.original_name,'content_type',d.content_type) else '{}'::jsonb end
 order by k.ordinal)
 from (values('license',1),('identity',2),('cv',3)) k(kind,ordinal)
 left join private.ovr_driver_documents d on d.driver_id=p_driver_id and d.kind=k.kind and d.current_version;
$fn$;
revoke all on function private.ovr_driver_documents_view(uuid,boolean) from public,anon,authenticated,service_role;
create function public.ovr_driver_documents_self() returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
begin if not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 return private.ovr_driver_documents_view(auth.uid(),false);end;
$fn$;
create function public.ovr_driver_admin_documents(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
begin if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501';end if;
 if not exists(select 1 from public.ovr_driver_profiles where user_id=p_user_id and archived_at is null) then raise exception 'Profil introuvable' using errcode='22023';end if;
 return private.ovr_driver_documents_view(p_user_id,true);end;
$fn$;

create function public.ovr_driver_document_begin(p_kind text) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); d private.ovr_driver_documents%rowtype; prior_path text;
begin
 if not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 if p_kind not in ('license','identity','cv') or p_kind is null then raise exception 'Type invalide' using errcode='22023';end if;
 perform 1 from public.ovr_driver_profiles where user_id=actor and archived_at is null for share;
 if not found or not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_kind,264920));
 select * into d from private.ovr_driver_documents where driver_id=actor and kind=p_kind and current_version for update;
 if found and d.status in ('submitted','approved') then return jsonb_build_object('state',d.status,'document_id',d.id);end if;
 if not found or d.status='rejected' then
   update private.ovr_driver_documents set current_version=false where driver_id=actor and kind=p_kind and current_version;
   insert into private.ovr_driver_documents(driver_id,kind) values(actor,p_kind) returning * into d;
 end if;
 select o.name into prior_path from storage.objects o where o.bucket_id='ovr-driver-dossier' and o.owner_id=actor::text
 and o.name ~ ('^'||actor::text||'/'||d.id::text||'/document[.](pdf|jpg|png|webp)$') limit 1;
 return jsonb_build_object('state','draft','document_id',d.id,'upload_prefix',actor::text||'/'||d.id::text||'/document','uploaded_path',prior_path);
end $fn$;
create function public.ovr_driver_document_submit(p_document_id uuid,p_path text,p_name text) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); d private.ovr_driver_documents%rowtype; meta jsonb; mime text; suffix text; size integer;
begin
 if not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 perform 1 from public.ovr_driver_profiles where user_id=actor and archived_at is null for share;
 if not found or not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 select * into d from private.ovr_driver_documents where id=p_document_id and driver_id=actor and current_version for update;
 if not found then raise exception 'Document introuvable' using errcode='42501';end if;
 if d.status='submitted' then return jsonb_build_object('state','submitted');end if;
 if d.status<>'draft' or p_path is null or p_path !~ ('^'||actor::text||'/'||d.id::text||'/document[.](pdf|jpg|png|webp)$') or coalesce(char_length(btrim(p_name)),0) not between 1 and 240 then raise exception 'Document invalide' using errcode='22023';end if;
 select o.metadata into meta from storage.objects o where o.bucket_id='ovr-driver-dossier' and o.name=p_path and o.owner_id=actor::text;
 if not found then raise exception 'Document introuvable' using errcode='22023';end if;
 mime:=lower(meta->>'mimetype');suffix:=split_part(p_path,'.',2);
 if mime is distinct from (case suffix when 'pdf' then 'application/pdf' when 'jpg' then 'image/jpeg' when 'png' then 'image/png' when 'webp' then 'image/webp' end)
 or coalesce(meta->>'size','') !~ '^[0-9]{1,8}$' then raise exception 'Type ou taille invalide' using errcode='22023';end if;
 size:=(meta->>'size')::integer;
 if size not between 1 and 10485760 then raise exception 'Taille invalide' using errcode='22023';end if;
 update private.ovr_driver_documents set status='submitted',storage_bucket='ovr-driver-dossier',storage_path=p_path,original_name=btrim(p_name),content_type=mime,file_size=size,submitted_at=clock_timestamp() where id=d.id;
 return jsonb_build_object('state','submitted');
end $fn$;
create function public.ovr_driver_admin_document_review(p_document_id uuid,p_approved boolean,p_reason text default null) returns boolean
language plpgsql security definer set search_path='' as $fn$
declare driver uuid;d private.ovr_driver_documents%rowtype;
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501';end if;
 if p_approved is null or (not p_approved and coalesce(char_length(btrim(p_reason)),0) not between 1 and 300) then return false;end if;
 select driver_id into driver from private.ovr_driver_documents where id=p_document_id;
 if not found then return false;end if;
 perform 1 from public.ovr_driver_profiles where user_id=driver and archived_at is null for update;
 if not found then return false;end if;
 select * into d from private.ovr_driver_documents where id=p_document_id and current_version and status='submitted' for update;
 if not found then return false;end if;
 if p_approved and not exists(select 1 from storage.objects o where o.bucket_id=d.storage_bucket and o.name=d.storage_path and o.owner_id=d.driver_id::text) then return false;end if;
 update private.ovr_driver_documents set status=case when p_approved then 'approved' else 'rejected' end,
 reviewed_at=clock_timestamp(),reviewer_id=auth.uid(),review_reason=case when p_approved then null else btrim(p_reason) end where id=d.id;
 return true;
end $fn$;
create function private.ovr_driver_documents_complete(p_driver_id uuid) returns boolean
language sql stable security definer set search_path='' as $fn$
 select count(*)=3 from private.ovr_driver_documents d
 where d.driver_id=p_driver_id and d.current_version and d.status='approved'
 and exists(select 1 from storage.objects o where o.bucket_id=d.storage_bucket and o.name=d.storage_path and o.owner_id=d.driver_id::text);
$fn$;
revoke all on function private.ovr_driver_documents_complete(uuid) from public,anon,authenticated,service_role;
create function private.ovr_driver_activation_requires_documents() returns trigger
language plpgsql security definer set search_path='' as $fn$
begin
 if new.state='active' and (tg_op='INSERT' or old.state is distinct from new.state) and
 (new.photo_status is distinct from 'approved' or not private.ovr_driver_documents_complete(new.user_id)) then
 raise exception 'Photo et tous les documents doivent être validés avant activation' using errcode='23514';
 end if;
 return new;
end $fn$;
revoke all on function private.ovr_driver_activation_requires_documents() from public,anon,authenticated,service_role;
create trigger ovr_driver_activation_requires_documents before insert or update of state on public.ovr_driver_profiles
for each row execute function private.ovr_driver_activation_requires_documents();

-- Existing active drivers retain active state. A future transition to active is always gated.
create or replace function public.ovr_driver_admin_photo_review(p_user_id uuid,p_approved boolean,p_reason text default null)
returns boolean language plpgsql security definer set search_path='' as $fn$
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501';end if;
 if p_approved is null or (not p_approved and coalesce(char_length(btrim(p_reason)),0) not between 1 and 300) then return false;end if;
 update public.ovr_driver_profiles set photo_status=case when p_approved then 'approved' else 'rejected' end,
 photo_reason=case when p_approved then null else btrim(p_reason) end
 where user_id=p_user_id and state='pending' and photo_status='pending' and archived_at is null;
 return found;
end $fn$;
create function public.ovr_driver_admin_activate(p_user_id uuid) returns text
language plpgsql security definer set search_path='' as $fn$
declare d public.ovr_driver_profiles%rowtype;recipient text;
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501';end if;
 select * into d from public.ovr_driver_profiles where user_id=p_user_id and archived_at is null for update;
 if not found or d.state<>'pending' or d.photo_status is distinct from 'approved' then return 'unavailable';end if;
 if not private.ovr_driver_documents_complete(p_user_id) then return 'missing_documents';end if;
 select lower(btrim(u.email)) into recipient from auth.users u where u.id=p_user_id and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now());
 if recipient is null or recipient='' then return 'unavailable';end if;
 update public.ovr_driver_profiles set state='active' where user_id=p_user_id;
 insert into public.ovr_driver_approval_email_outbox(user_id,recipient_email,first_name) values(p_user_id,recipient,d.first_name) on conflict(user_id) do nothing;
 return 'active';
end $fn$;
revoke all on function public.ovr_driver_documents_self(),public.ovr_driver_admin_documents(uuid),public.ovr_driver_document_begin(text),public.ovr_driver_document_submit(uuid,text,text),public.ovr_driver_admin_document_review(uuid,boolean,text),public.ovr_driver_admin_activate(uuid),public.ovr_driver_admin_photo_review(uuid,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_documents_self(),public.ovr_driver_admin_documents(uuid),public.ovr_driver_document_begin(text),public.ovr_driver_document_submit(uuid,text,text),public.ovr_driver_admin_document_review(uuid,boolean,text),public.ovr_driver_admin_activate(uuid),public.ovr_driver_admin_photo_review(uuid,boolean,text) to authenticated;
commit;
notify pgrst,'reload schema';
