-- Secure professional document requests. Existing business and user data is preserved.
create table if not exists public.business_document_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  requested_by uuid not null references auth.users(id) on delete restrict,
  reason text not null,
  status text not null default 'requested' check (status in ('requested','submitted','reviewed','cancelled')),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  reviewed_at timestamptz
);
create index if not exists business_document_requests_owner_status_idx on public.business_document_requests(owner_id,status,created_at desc);
create unique index if not exists business_document_requests_one_open_idx on public.business_document_requests(business_id) where status='requested';

create table if not exists public.business_review_documents (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.business_document_requests(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  storage_path text not null unique,
  original_name text not null,
  content_type text not null check (content_type in ('application/pdf','image/jpeg','image/png')),
  file_size integer not null check (file_size between 1 and 10485760),
  uploaded_at timestamptz not null default now()
);
create index if not exists business_review_documents_business_idx on public.business_review_documents(business_id,uploaded_at desc);
alter table public.business_document_requests enable row level security;
alter table public.business_review_documents enable row level security;
revoke all on public.business_document_requests, public.business_review_documents from anon, authenticated;
grant select on public.business_document_requests, public.business_review_documents to authenticated;

drop policy if exists business_document_requests_owner_or_admin_read on public.business_document_requests;
create policy business_document_requests_owner_or_admin_read on public.business_document_requests for select to authenticated
using ((public.is_ovr_admin()) or (owner_id=(select auth.uid()) and public.ovr_professional_aal_satisfied()));
drop policy if exists business_review_documents_owner_or_admin_read on public.business_review_documents;
create policy business_review_documents_owner_or_admin_read on public.business_review_documents for select to authenticated
using ((public.is_ovr_admin()) or (owner_id=(select auth.uid()) and public.ovr_professional_aal_satisfied()));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('ovr-business-review','ovr-business-review',false,10485760,array['application/pdf','image/jpeg','image/png'])
on conflict(id) do update set public=false,file_size_limit=10485760,allowed_mime_types=array['application/pdf','image/jpeg','image/png'];

drop policy if exists ovr_business_review_select_owner_or_admin on storage.objects;
create policy ovr_business_review_select_owner_or_admin on storage.objects for select to authenticated
using (bucket_id='ovr-business-review' and (
  public.is_ovr_admin() or (
    (storage.foldername(name))[1]=(select auth.uid())::text
    and public.ovr_professional_aal_satisfied()
  )
));
drop policy if exists ovr_business_review_insert_owner_open_request on storage.objects;
create policy ovr_business_review_insert_owner_open_request on storage.objects for insert to authenticated
with check (bucket_id='ovr-business-review' and (storage.foldername(name))[1]=(select auth.uid())::text
  and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role='professional')
  and public.ovr_professional_aal_satisfied()
  and exists(select 1 from public.business_document_requests r where r.id::text=(storage.foldername(name))[2] and r.owner_id=(select auth.uid()) and r.status='requested'));

create or replace function public.record_ovr_business_document_request()
returns trigger language plpgsql security definer set search_path=''
as $$
declare owner uuid;
begin
  if new.action <> 'needs_information' then return new; end if;
  select owner_id into owner from public.businesses where id=new.business_id;
  if owner is null then return new; end if;
  update public.business_document_requests set requested_by=new.admin_id,reason=new.reason,created_at=now()
  where business_id=new.business_id and status='requested';
  if not found then
    insert into public.business_document_requests(business_id,owner_id,requested_by,reason)
    values(new.business_id,owner,new.admin_id,new.reason);
  end if;
  return new;
end;
$$;
drop trigger if exists business_document_request_after_review on public.business_status_history;
create trigger business_document_request_after_review after insert on public.business_status_history
for each row execute function public.record_ovr_business_document_request();

create or replace function public.submit_ovr_business_review_document(
  target_request_id uuid, requested_storage_path text, requested_original_name text,
  requested_content_type text, requested_file_size integer
)
returns public.business_document_requests
language plpgsql security definer set search_path=''
as $$
declare uid uuid := (select auth.uid()); request_row public.business_document_requests; saved public.business_document_requests;
begin
  if uid is null or not public.ovr_professional_aal_satisfied() or not exists(select 1 from public.user_roles where user_id=uid and role='professional') then
    raise exception 'Professional verified session required.' using errcode='42501';
  end if;
  if requested_content_type not in ('application/pdf','image/jpeg','image/png') or requested_file_size not between 1 and 10485760
    or requested_storage_path not like uid::text || '/' || target_request_id::text || '/%' then
    raise exception 'Document type, size or path is invalid.' using errcode='22023';
  end if;
  select * into request_row from public.business_document_requests where id=target_request_id and owner_id=uid and status='requested' for update;
  if not found then raise exception 'No open document request was found.' using errcode='P0002'; end if;
  if not exists(select 1 from storage.objects where bucket_id='ovr-business-review' and name=requested_storage_path and owner_id=uid::text) then
    raise exception 'Uploaded file was not found in private storage.' using errcode='P0002';
  end if;
  insert into public.business_review_documents(request_id,business_id,owner_id,storage_path,original_name,content_type,file_size)
  values(request_row.id,request_row.business_id,uid,requested_storage_path,left(requested_original_name,240),requested_content_type,requested_file_size);
  update public.business_document_requests set status='submitted',submitted_at=now() where id=request_row.id returning * into saved;
  update public.businesses set status='pending',updated_at=now() where id=request_row.business_id;
  insert into public.professional_notifications(user_id,business_id,notification_type,title,body,metadata)
  values(uid,request_row.business_id,'business_document_received','Document transmis à OVR','Votre document a été transmis. L’analyse de votre dossier sera effectuée sous 48 heures maximum.',jsonb_build_object('request_id',request_row.id));
  return saved;
end;
$$;
revoke all on function public.submit_ovr_business_review_document(uuid,text,text,text,integer) from public,anon;
grant execute on function public.submit_ovr_business_review_document(uuid,text,text,text,integer) to authenticated;

notify pgrst,'reload schema';
