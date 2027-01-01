create table public.myovr_booking_complaints (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references public.customer_bookings(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check(category in ('assault','fine','bad_experience','vehicle_damage','payment','delay','other')),
  details text not null check (char_length(details) between 10 and 4000),
  damage_area text check(damage_area in ('interior','exterior','both')),
  check ((category='vehicle_damage' and damage_area is not null) or (category<>'vehicle_damage' and damage_area is null)),
  status text not null default 'draft' check(status in ('draft','submitted')),
  photo_paths text[] not null default '{}' check(cardinality(photo_paths)<=5),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  resolution_state text not null default 'open' check(resolution_state in ('open','resolved')),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  check ((resolution_state='open' and resolved_at is null) or (resolution_state='resolved' and status='submitted' and resolved_at is not null)),
  check ((status='draft' and submitted_at is null) or (status='submitted' and submitted_at is not null))
);
create index myovr_booking_complaints_user_idx on public.myovr_booking_complaints(user_id);
create index myovr_booking_complaints_priority_idx on public.myovr_booking_complaints(resolution_state,submitted_at desc) where status='submitted';
create index myovr_booking_complaints_submitted_idx on public.myovr_booking_complaints(submitted_at desc) where status='submitted';
alter table public.myovr_booking_complaints enable row level security;
revoke all on public.myovr_booking_complaints from public,anon,authenticated;
grant select on public.myovr_booking_complaints to authenticated;
create policy myovr_complaint_read on public.myovr_booking_complaints for select to authenticated
using (user_id=(select auth.uid()) or (status='submitted' and (select public.is_ovr_admin())));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('myovr-complaint-evidence','myovr-complaint-evidence',false,10485760,
 array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf']);

create function public.myovr_complaint_evidence_access(p_path text,p_write boolean)
returns boolean language sql stable security invoker set search_path = ''
as $$
select auth.uid() is not null and exists (
 select 1 from public.myovr_booking_complaints c
 where p_path=any(c.photo_paths)
 and ((c.user_id=auth.uid() and (not p_write or c.status='draft'))
 or (not p_write and c.status='submitted' and public.is_ovr_admin()))
)
$$;
revoke all on function public.myovr_complaint_evidence_access(text,boolean) from public,anon,authenticated;
grant execute on function public.myovr_complaint_evidence_access(text,boolean) to authenticated;

create policy myovr_claim_read_photo on storage.objects for select to authenticated
using (bucket_id='myovr-complaint-evidence' and public.myovr_complaint_evidence_access(name,false));
create policy myovr_claim_read_guard on storage.objects as restrictive for select to authenticated
using (bucket_id<>'myovr-complaint-evidence' or public.myovr_complaint_evidence_access(name,false));
create policy myovr_claim_anon_read_guard on storage.objects as restrictive for select to anon
using (bucket_id<>'myovr-complaint-evidence');
create policy myovr_claim_upload_photo on storage.objects for insert to authenticated
with check (bucket_id='myovr-complaint-evidence' and public.myovr_complaint_evidence_access(name,true));
create policy myovr_claim_upload_guard on storage.objects as restrictive for insert to authenticated
with check (bucket_id<>'myovr-complaint-evidence' or public.myovr_complaint_evidence_access(name,true));
create policy myovr_claim_anon_upload_guard on storage.objects as restrictive for insert to anon
with check (bucket_id<>'myovr-complaint-evidence');
create policy myovr_claim_update_guard on storage.objects as restrictive for update to anon,authenticated
using (bucket_id<>'myovr-complaint-evidence') with check (bucket_id<>'myovr-complaint-evidence');
create policy myovr_claim_delete_guard on storage.objects as restrictive for delete to anon,authenticated
using (bucket_id<>'myovr-complaint-evidence');

create function public.myovr_prepare_complaint(p_booking_id uuid,p_category text,p_details text,p_damage_area text,p_file_keys text[] default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); b public.customer_bookings; c public.myovr_booking_complaints;
  cleaned text:=btrim(coalesce(p_details,'')); keys text[]:=coalesce(p_file_keys,'{}'); paths text[];
begin
 if u is null or auth.role()<>'authenticated' then raise exception 'Connexion requise.' using errcode='42501'; end if;
 if p_category is null or p_category not in ('assault','fine','bad_experience','vehicle_damage','payment','delay','other') then raise exception 'Choisissez un motif.' using errcode='22023'; end if;
 if (p_category='vehicle_damage' and (p_damage_area is null or p_damage_area not in ('interior','exterior','both'))) or (p_category<>'vehicle_damage' and p_damage_area is not null) then raise exception 'Précisez la partie du véhicule concernée.' using errcode='22023'; end if;
 if char_length(regexp_replace(cleaned,'^[[:space:]]+|[[:space:]]+$','','g'))<10 or char_length(cleaned)>4000 then raise exception 'Décrivez les faits (10 à 4 000 caractères).' using errcode='22023'; end if;
 if cardinality(keys)>5 or exists(select 1 from unnest(keys) k where k is null or k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|heic|heif|pdf)$') or cardinality(keys)<>(select count(distinct k) from unnest(keys) k) then raise exception 'Justificatifs invalides.' using errcode='22023'; end if;
 select * into b from public.customer_bookings where id=p_booking_id and user_id=u and status='completed' for share;
 if not found then raise exception 'Cette course terminée ne vous appartient pas ou n’est pas disponible.' using errcode='42501'; end if;
 insert into public.myovr_booking_complaints(booking_id,user_id,category,details,damage_area)
 values(b.id,u,p_category,cleaned,p_damage_area) on conflict(booking_id) do nothing;
 select * into c from public.myovr_booking_complaints where booking_id=b.id and user_id=u for update;
 if not found then raise exception 'Réclamation indisponible.' using errcode='42501'; end if;
 if c.status='submitted' then return jsonb_build_object('id',c.id,'status','submitted'); end if;
 select coalesce(array_agg(u::text||'/'||c.id::text||'/'||k order by ord),'{}') into paths from unnest(keys) with ordinality t(k,ord);
 update public.myovr_booking_complaints set category=p_category,details=cleaned,damage_area=p_damage_area,photo_paths=paths where id=c.id;
 return jsonb_build_object('id',c.id,'status','draft','photo_paths',paths);
end $$;
revoke all on function public.myovr_prepare_complaint(uuid,text,text,text,text[]) from public,anon,authenticated;
grant execute on function public.myovr_prepare_complaint(uuid,text,text,text,text[]) to authenticated;

create function public.myovr_submit_complaint(p_complaint_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); c public.myovr_booking_complaints; b public.customer_bookings;
begin
 if u is null or auth.role()<>'authenticated' then raise exception 'Connexion requise.' using errcode='42501'; end if;
 select * into c from public.myovr_booking_complaints where id=p_complaint_id and user_id=u for update;
 if not found then raise exception 'Réclamation indisponible.' using errcode='42501'; end if;
 if c.status='submitted' then return jsonb_build_object('id',c.id,'status','submitted','already_submitted',true); end if;
 select * into b from public.customer_bookings where id=c.booking_id and user_id=u and status='completed' for share;
 if not found then raise exception 'Course terminée indisponible.' using errcode='42501'; end if;
 if (select count(*) from storage.objects o where o.bucket_id='myovr-complaint-evidence' and o.name=any(c.photo_paths) and o.owner_id=u::text)<>cardinality(c.photo_paths) then raise exception 'Un justificatif n’a pas été reçu. Vérifiez le téléversement.' using errcode='22023'; end if;
 update public.myovr_booking_complaints set status='submitted',submitted_at=now() where id=c.id;
 insert into public.admin_notifications(notification_type,user_id,account_type,payload)
 values ('customer_complaint',u,'customer',jsonb_build_object('booking_id',b.id,'reservation_number',b.reservation_number,'complaint_id',c.id,'category',c.category));
 return jsonb_build_object('id',c.id,'status','submitted','already_submitted',false);
end $$;
revoke all on function public.myovr_submit_complaint(uuid) from public,anon,authenticated;
grant execute on function public.myovr_submit_complaint(uuid) to authenticated;

create function public.ovr_admin_resolve_complaint(p_complaint_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.myovr_booking_complaints;
begin
 if auth.uid() is null or auth.role()<>'authenticated' or not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis.' using errcode='42501'; end if;
 select * into c from public.myovr_booking_complaints where id=p_complaint_id and status='submitted' for update;
 if not found then raise exception 'Réclamation introuvable.' using errcode='P0002'; end if;
 if c.resolution_state='resolved' then return jsonb_build_object('id',c.id,'resolution_state','resolved','changed',false); end if;
 update public.myovr_booking_complaints set resolution_state='resolved',resolved_at=now(),resolved_by=auth.uid() where id=c.id and status='submitted';
 return jsonb_build_object('id',c.id,'resolution_state','resolved','changed',true);
end $$;
revoke all on function public.ovr_admin_resolve_complaint(uuid) from public,anon,authenticated;
grant execute on function public.ovr_admin_resolve_complaint(uuid) to authenticated;
