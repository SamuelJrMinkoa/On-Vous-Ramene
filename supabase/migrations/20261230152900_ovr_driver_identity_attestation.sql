begin;
alter table private.ovr_driver_documents drop constraint ovr_driver_documents_kind_check,
 add constraint ovr_driver_documents_kind_check check(kind in ('license','identity','cv','driving_rights')),
 add column identity_type text check(identity_type in ('passport','identity_card')),
 add column issuing_country text check(char_length(issuing_country) between 2 and 80),
 add column identity_metadata_state text check(identity_metadata_state in ('draft','submitted','approved','rejected')),
 add column identity_attempt_id uuid,
 add column identity_back_path text unique,
 add column identity_back_name text,
 add column identity_back_content_type text,
 add column identity_back_size integer check(identity_back_size between 1 and 10485760),
 add column identity_metadata_reviewed_at timestamptz,
 add column identity_metadata_reviewer uuid references auth.users(id) on delete set null,
 add column identity_metadata_reason text,
 add constraint ovr_identity_metadata_shape check(identity_metadata_state is null or (kind='identity' and identity_type is not null and issuing_country is not null and identity_attempt_id is not null)),
 add constraint ovr_identity_metadata_files check(identity_metadata_state not in ('submitted','approved') or (storage_path is not null and ((identity_type='identity_card')=(identity_back_path is not null))));
-- Existing identity records remain untouched; metadata is null and needs a separately reviewed transition.

create table private.ovr_driver_attestation_versions(
 version text primary key,content_text text not null,content_hash text not null unique check(content_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),unique(version,content_hash),check(content_hash=encode(extensions.digest(content_text,'sha256'),'hex'))
);
create table private.ovr_driver_attestation_config(singleton boolean primary key check(singleton),version text not null references private.ovr_driver_attestation_versions(version));
create table private.ovr_driver_attestation_signatures(
 driver_id uuid not null references auth.users(id) on delete cascade,version text not null references private.ovr_driver_attestation_versions(version),
 content_hash text not null,signer_first_name text not null,signer_last_name text not null,signed_at timestamptz not null default clock_timestamp(),
 accepted boolean not null check(accepted),session_id uuid not null,primary key(driver_id,version),foreign key(version,content_hash) references private.ovr_driver_attestation_versions(version,content_hash)
);
alter table private.ovr_driver_attestation_versions enable row level security;
alter table private.ovr_driver_attestation_config enable row level security;
alter table private.ovr_driver_attestation_signatures enable row level security;
revoke all on private.ovr_driver_attestation_versions,private.ovr_driver_attestation_config,private.ovr_driver_attestation_signatures from public,anon,authenticated,service_role;
insert into private.ovr_driver_attestation_versions(version,content_text,content_hash) values('ovr-chauffeur-attestation-2026-12-30-v1',$attestation${"consent":"Je soussigné(e), certifie avoir pris connaissance de cette attestation, j’accepte l’ensemble de ses engagements et j’atteste sur l’honneur m’engager à les respecter lors de chaque mission OVR.","intro":"J’atteste sur l’honneur avoir pris connaissance des engagements ci-dessous et m’engage à les respecter lors de chaque mission réalisée pour On Vous Ramène (OVR).","sections":[{"text":"Je m’engage à conduire sans avoir consommé d’alcool ni de stupéfiants et à ne pas prendre le volant si mon état, ma fatigue ou un traitement affecte ma vigilance. Je signale immédiatement toute incapacité à OVR et n’effectue pas la mission dans ces conditions.","title":"01  Sobriété et aptitude à la conduite"},{"text":"Je respecte le Code de la route, les consignes et les protocoles de sécurité d’OVR. Je conduis avec prudence, veille à la sécurité des occupants et n’entreprends aucune action mettant en danger le client, les tiers ou le véhicule confié.","title":"02  Sécurité routière"},{"text":"Je traite toute personne avec dignité, respect et sans discrimination. Je m’interdis toute violence physique, verbale ou sexuelle, menace, intimidation, harcèlement, comportement déplacé ou abus de vulnérabilité, notamment envers les femmes, les enfants et les personnes fragiles.","title":"03  Respect et comportement professionnel"},{"text":"J’utilise les coordonnées des clients uniquement pour organiser et réaliser la mission attribuée par OVR, notamment convenir du lieu de prise en charge. Je ne les conserve, partage ni ne réutilise à des fins personnelles, commerciales, de sollicitation, de harcèlement ou pour contacter le client après la mission en dehors d’une nécessité professionnelle autorisée par OVR.","title":"04  Confidentialité et coordonnées des clients"},{"text":"Je signale sans délai tout incident, comportement inapproprié, perte de données ou difficulté susceptible de compromettre la sécurité d’une course. Je comprends que le non-respect de ces engagements peut entraîner une mesure appropriée, notamment le retrait de missions ou la suspension de mon accès chauffeur.","title":"05  Signalement et responsabilité"}],"title":"Attestation sur l’honneur et engagement du chauffeur OVR","version":"ovr-chauffeur-attestation-2026-12-30-v1"}$attestation$,'ae78a5af3d4b00a9f5ac9e9b5e717c05f8c0b2b5f1053b8f4520a83a09aa88af');
insert into private.ovr_driver_attestation_config(singleton,version) values(true,'ovr-chauffeur-attestation-2026-12-30-v1');

create function public.ovr_driver_attestation_self() returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
begin
 if not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 return (select jsonb_build_object('version',v.version,'content_hash',v.content_hash,'content_text',v.content_text,
 'state',case when sig.driver_id is not null then 'signed' else 'missing' end,'signed_at',sig.signed_at)
 from private.ovr_driver_attestation_config cfg join private.ovr_driver_attestation_versions v on v.version=cfg.version
 left join private.ovr_driver_attestation_signatures sig on sig.driver_id=auth.uid() and sig.version=v.version);
end $fn$;
create function public.ovr_driver_attestation_sign(p_version text,p_content_hash text,p_first_name text,p_last_name text,p_accepted boolean)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid();p public.ovr_driver_profiles%rowtype;v private.ovr_driver_attestation_versions%rowtype;sig private.ovr_driver_attestation_signatures%rowtype;
begin
 if not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 if p_accepted is distinct from true then raise exception 'Consentement explicite requis' using errcode='22023';end if;
 select * into p from public.ovr_driver_profiles where user_id=actor and archived_at is null for share;
 if not found or not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 if coalesce(char_length(btrim(p_first_name)),0) not between 1 and 80 or coalesce(char_length(btrim(p_last_name)),0) not between 1 and 80
 or lower(regexp_replace(btrim(p_first_name),'[[:space:]]+',' ','g')) is distinct from lower(regexp_replace(btrim(p.first_name),'[[:space:]]+',' ','g'))
 or lower(regexp_replace(btrim(p_last_name),'[[:space:]]+',' ','g')) is distinct from lower(regexp_replace(btrim(p.last_name),'[[:space:]]+',' ','g'))
 then raise exception 'Les noms doivent correspondre à votre profil' using errcode='22023';end if;
 select ver.* into v from private.ovr_driver_attestation_config cfg join private.ovr_driver_attestation_versions ver on ver.version=cfg.version
 where ver.version=p_version and ver.content_hash=p_content_hash;
 if not found then raise exception 'La version de l’attestation a changé' using errcode='22023';end if;
 insert into private.ovr_driver_attestation_signatures(driver_id,version,content_hash,signer_first_name,signer_last_name,accepted,session_id)
 values(actor,v.version,v.content_hash,btrim(p.first_name),btrim(p.last_name),true,public.ovr_driver_current_session()) on conflict(driver_id,version) do nothing;
 select * into sig from private.ovr_driver_attestation_signatures where driver_id=actor and version=v.version;
 return jsonb_build_object('state','signed','version',sig.version,'content_hash',sig.content_hash,'signed_at',sig.signed_at);
end $fn$;
revoke all on function public.ovr_driver_attestation_self(),public.ovr_driver_attestation_sign(text,text,text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_attestation_self(),public.ovr_driver_attestation_sign(text,text,text,text,boolean) to authenticated;



create or replace function public.ovr_driver_document_can_upload(p_path text)
returns boolean language sql stable security definer set search_path='' as $fn$
 select private.ovr_driver_documents_owner_allowed() and exists(
 select 1 from private.ovr_driver_documents d where d.driver_id=auth.uid() and d.current_version and (
  (d.status='draft' and (d.kind<>'identity' or d.identity_metadata_state='draft')
   and p_path ~ ('^'||d.driver_id::text||'/'||d.id::text||'/document[.](pdf|jpg|png|webp)$')
   and not exists(select 1 from storage.objects o where o.bucket_id='ovr-driver-dossier' and o.name like d.driver_id::text||'/'||d.id::text||'/document.%'))
  or
  (d.kind='identity' and d.identity_metadata_state='draft' and d.identity_type='identity_card'
   and p_path ~ ('^'||d.driver_id::text||'/'||d.id::text||'/verso-'||d.identity_attempt_id::text||'[.](pdf|jpg|png|webp)$')
   and not exists(select 1 from storage.objects o where o.bucket_id='ovr-driver-dossier' and o.name like d.driver_id::text||'/'||d.id::text||'/verso-'||d.identity_attempt_id::text||'.%'))
 ));
$fn$;
create or replace function public.ovr_driver_document_can_download(p_path text)
returns boolean language sql stable security definer set search_path='' as $fn$
 select coalesce(public.is_ovr_admin(),false) and exists(select 1 from private.ovr_driver_documents d where d.current_version and
 ((d.status in ('submitted','approved','rejected') and d.storage_bucket='ovr-driver-dossier' and d.storage_path=p_path)
 or (d.kind='identity' and d.identity_metadata_state in ('submitted','approved','rejected') and d.identity_back_path=p_path)));
$fn$;
create or replace function private.ovr_driver_documents_view(p_driver_id uuid,p_admin boolean) returns jsonb
language sql stable security definer set search_path='' as $fn$
 select jsonb_agg(jsonb_build_object('kind',k.kind,'state',
 case when k.kind='honor_attestation' and sig.driver_id is not null then 'signed'
 when k.kind='identity' and d.status in ('submitted','approved') and (d.identity_metadata_state is null or d.identity_metadata_state='draft') then 'metadata_required'
 when k.kind='identity' and d.identity_metadata_state='submitted' then 'submitted'
 when k.kind='identity' and d.identity_metadata_state='rejected' then 'rejected'
 else coalesce(d.status,'missing') end,
 'document_id',d.id,'submitted_at',d.submitted_at,'reviewed_at',coalesce(d.identity_metadata_reviewed_at,d.reviewed_at),
 'reason',coalesce(d.identity_metadata_reason,d.review_reason),
 'identity_type',d.identity_type,'issuing_country',d.issuing_country,'has_received_front',coalesce(d.status in ('submitted','approved') and d.storage_path is not null,false),
 'optional',k.kind='driving_rights','signed_at',case when k.kind='honor_attestation' then sig.signed_at end) ||
 case when p_admin then jsonb_build_object('bucket',d.storage_bucket,'path',d.storage_path,'name',d.original_name,'content_type',d.content_type,
 'back_bucket',case when d.identity_back_path is not null then 'ovr-driver-dossier' end,'back_path',d.identity_back_path,'back_name',d.identity_back_name) || case when k.kind='honor_attestation' and sig.driver_id is not null then jsonb_build_object('signer_first_name',sig.signer_first_name,'signer_last_name',sig.signer_last_name,'version',sig.version,'content_hash',sig.content_hash,'content_text',ver.content_text) else '{}'::jsonb end else '{}'::jsonb end
 order by k.ordinal)
 from (values('license',1),('identity',2),('cv',3),('honor_attestation',4),('driving_rights',5)) k(kind,ordinal)
 left join private.ovr_driver_documents d on d.driver_id=p_driver_id and d.kind=k.kind and d.current_version
 left join private.ovr_driver_attestation_config cfg on cfg.singleton and k.kind='honor_attestation'
 left join private.ovr_driver_attestation_versions ver on ver.version=cfg.version
 left join private.ovr_driver_attestation_signatures sig on sig.driver_id=p_driver_id and sig.version=cfg.version;
$fn$;

create function public.ovr_driver_identity_begin(p_type text,p_country text,p_replace_front boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); d private.ovr_driver_documents%rowtype; front_path text; back_path text; country text:=btrim(p_country);
begin
 if not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 if p_type is null or p_type not in ('passport','identity_card') or coalesce(char_length(country),0) not between 2 and 80 or country ~ '[[:cntrl:]]' then raise exception 'Type ou pays invalide' using errcode='22023';end if;
 perform 1 from public.ovr_driver_profiles where user_id=actor and archived_at is null for share;
 if not found or not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':identity',264920));
 select * into d from private.ovr_driver_documents where driver_id=actor and kind='identity' and current_version for update;
 if found and d.identity_metadata_state in ('submitted','approved') then return jsonb_build_object('state',d.identity_metadata_state,'document_id',d.id);end if;
 if not found or d.status='rejected' or (coalesce(p_replace_front,false) and d.storage_path is not null and (d.identity_metadata_state is null or d.identity_metadata_state in ('draft','rejected'))) then
   update private.ovr_driver_documents set current_version=false where driver_id=actor and kind='identity' and current_version;
   insert into private.ovr_driver_documents(driver_id,kind) values(actor,'identity') returning * into d;
 end if;
 update private.ovr_driver_documents set identity_type=p_type,issuing_country=country,identity_metadata_state='draft',
 identity_attempt_id=case when d.identity_metadata_state='draft' and d.identity_attempt_id is not null then d.identity_attempt_id else gen_random_uuid() end,
 identity_back_path=null,identity_back_name=null,identity_back_content_type=null,identity_back_size=null,
 identity_metadata_reviewed_at=null,identity_metadata_reviewer=null,identity_metadata_reason=null
 where id=d.id returning * into d;
 front_path:=d.storage_path;
 if front_path is null then
 select o.name into front_path from storage.objects o where o.bucket_id='ovr-driver-dossier' and o.owner_id=actor::text
 and o.name ~ ('^'||actor::text||'/'||d.id::text||'/document[.](pdf|jpg|png|webp)$') order by o.name limit 1;
 end if;
 if p_type='identity_card' then
 select o.name into back_path from storage.objects o where o.bucket_id='ovr-driver-dossier' and o.owner_id=actor::text
 and o.name ~ ('^'||actor::text||'/'||d.id::text||'/verso-'||d.identity_attempt_id::text||'[.](pdf|jpg|png|webp)$') order by o.name limit 1;
 end if;
 return jsonb_build_object('state','draft','document_id',d.id,'front_prefix',actor::text||'/'||d.id::text||'/document','back_prefix',actor::text||'/'||d.id::text||'/verso-'||d.identity_attempt_id::text,
 'front_path',front_path,'back_path',back_path,'front_received',d.storage_path is not null);
end $fn$;

create function private.ovr_driver_identity_file(p_bucket text,p_path text,p_owner uuid) returns jsonb
language sql stable security definer set search_path='' as $fn$
 select jsonb_build_object('mime',lower(o.metadata->>'mimetype'),'size',(o.metadata->>'size')::integer)
 from storage.objects o where o.bucket_id=p_bucket and o.name=p_path and o.owner_id=p_owner::text
 and lower(o.metadata->>'mimetype')=case split_part(p_path,'.',2) when 'pdf' then 'application/pdf' when 'jpg' then 'image/jpeg' when 'png' then 'image/png' when 'webp' then 'image/webp' end
 and case when coalesce(o.metadata->>'size','') ~ '^[0-9]{1,8}$' then (o.metadata->>'size')::integer between 1 and 10485760 else false end;
$fn$;
revoke all on function private.ovr_driver_identity_file(text,text,uuid) from public,anon,authenticated,service_role;

create function public.ovr_driver_identity_submit(p_document_id uuid,p_type text,p_country text,p_front_path text,p_front_name text,p_back_path text default null,p_back_name text default null) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare actor uuid:=auth.uid(); d private.ovr_driver_documents%rowtype; front jsonb; back jsonb; bucket text;
begin
 if not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 perform 1 from public.ovr_driver_profiles where user_id=actor and archived_at is null for share;
 if not found or not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 select * into d from private.ovr_driver_documents where id=p_document_id and driver_id=actor and current_version and kind='identity' for update;
 if not found then raise exception 'Document introuvable' using errcode='42501';end if;
 if d.identity_metadata_state='submitted' then return jsonb_build_object('state','submitted');end if;
 if d.identity_metadata_state is distinct from 'draft' or p_type is distinct from d.identity_type or btrim(p_country) is distinct from d.issuing_country then raise exception 'Type ou pays invalide' using errcode='22023';end if;
 bucket:=coalesce(d.storage_bucket,'ovr-driver-dossier');
 if d.storage_path is not null then
  if p_front_path is distinct from d.storage_path then raise exception 'Document transmis différent' using errcode='22023';end if;
 else
  if p_front_path is null or p_front_path !~ ('^'||actor::text||'/'||d.id::text||'/document[.](pdf|jpg|png|webp)$') or coalesce(char_length(btrim(p_front_name)),0) not between 1 and 240 then raise exception 'Recto ou passeport invalide' using errcode='22023';end if;
 end if;
 front:=private.ovr_driver_identity_file(bucket,p_front_path,actor);
 if front is null then raise exception 'Document introuvable ou invalide' using errcode='22023';end if;
 if p_type='identity_card' then
  if p_back_path is null or p_back_path=p_front_path or p_back_path !~ ('^'||actor::text||'/'||d.id::text||'/verso-'||d.identity_attempt_id::text||'[.](pdf|jpg|png|webp)$') or coalesce(char_length(btrim(p_back_name)),0) not between 1 and 240 then raise exception 'Le verso est obligatoire' using errcode='22023';end if;
  back:=private.ovr_driver_identity_file('ovr-driver-dossier',p_back_path,actor);
  if back is null then raise exception 'Verso introuvable ou invalide' using errcode='22023';end if;
 elsif p_back_path is not null or p_back_name is not null then raise exception 'Le passeport nécessite un seul fichier' using errcode='22023';end if;
 update private.ovr_driver_documents set
 status=case when d.status='approved' then 'approved' else 'submitted' end,storage_bucket=bucket,storage_path=p_front_path,
 original_name=coalesce(d.original_name,btrim(p_front_name)),content_type=front->>'mime',file_size=(front->>'size')::integer,
 submitted_at=coalesce(d.submitted_at,clock_timestamp()),identity_metadata_state='submitted',
 identity_back_path=p_back_path,identity_back_name=btrim(p_back_name),identity_back_content_type=back->>'mime',identity_back_size=(back->>'size')::integer
 where id=d.id;
 return jsonb_build_object('state','submitted');
end $fn$;

create or replace function public.ovr_driver_admin_document_review(p_document_id uuid,p_approved boolean,p_reason text default null)
returns boolean language plpgsql security definer set search_path='' as $fn$
declare driver uuid;d private.ovr_driver_documents%rowtype;
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501';end if;
 if p_approved is null or (not p_approved and coalesce(char_length(btrim(p_reason)),0) not between 1 and 300) then return false;end if;
 select driver_id into driver from private.ovr_driver_documents where id=p_document_id;
 if not found then return false;end if;
 perform 1 from public.ovr_driver_profiles where user_id=driver and archived_at is null for update;
 if not found then return false;end if;
 select * into d from private.ovr_driver_documents where id=p_document_id and current_version and
 ((kind='identity' and identity_metadata_state='submitted') or (kind<>'identity' and status='submitted')) for update;
 if not found then return false;end if;
 if p_approved and not exists(select 1 from storage.objects o where o.bucket_id=d.storage_bucket and o.name=d.storage_path and o.owner_id=d.driver_id::text) then return false;end if;
 if d.kind='identity' then
  if p_approved and (private.ovr_driver_identity_file(d.storage_bucket,d.storage_path,d.driver_id) is null
   or (d.identity_type='identity_card' and private.ovr_driver_identity_file('ovr-driver-dossier',d.identity_back_path,d.driver_id) is null)) then return false;end if;
  update private.ovr_driver_documents set identity_metadata_state=case when p_approved then 'approved' else 'rejected' end,
   identity_metadata_reviewed_at=clock_timestamp(),identity_metadata_reviewer=auth.uid(),identity_metadata_reason=case when p_approved then null else btrim(p_reason) end,
   status=case when d.status='approved' then 'approved' when p_approved then 'approved' else 'rejected' end,
   reviewed_at=case when d.status='approved' then d.reviewed_at else clock_timestamp() end,
   reviewer_id=case when d.status='approved' then d.reviewer_id else auth.uid() end,
   review_reason=case when d.status='approved' or p_approved then null else btrim(p_reason) end where id=d.id;
 else
  update private.ovr_driver_documents set status=case when p_approved then 'approved' else 'rejected' end,
 reviewed_at=clock_timestamp(),reviewer_id=auth.uid(),review_reason=case when p_approved then null else btrim(p_reason) end where id=d.id;
 end if;
 return true;
end $fn$;

create or replace function private.ovr_driver_documents_complete(p_driver_id uuid) returns boolean
language sql stable security definer set search_path='' as $fn$
 select count(*)=3 and exists(select 1 from private.ovr_driver_attestation_signatures sig join private.ovr_driver_attestation_config cfg on cfg.version=sig.version join private.ovr_driver_attestation_versions v on v.version=sig.version and v.content_hash=sig.content_hash where sig.driver_id=p_driver_id) from private.ovr_driver_documents d where d.driver_id=p_driver_id and d.current_version and d.status='approved'
 and d.kind in ('license','identity','cv')
 and exists(select 1 from storage.objects o where o.bucket_id=d.storage_bucket and o.name=d.storage_path and o.owner_id=d.driver_id::text)
 and (d.kind<>'identity' or (d.identity_metadata_state='approved' and private.ovr_driver_identity_file(d.storage_bucket,d.storage_path,d.driver_id) is not null
 and (d.identity_type='passport' or (d.identity_type='identity_card' and private.ovr_driver_identity_file('ovr-driver-dossier',d.identity_back_path,d.driver_id) is not null))));
$fn$;
CREATE OR REPLACE FUNCTION public.ovr_driver_document_begin(p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); d private.ovr_driver_documents%rowtype; prior_path text;
begin
 if not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 if p_kind not in ('license','cv','driving_rights') or p_kind is null then raise exception 'Type invalide' using errcode='22023';end if;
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
end $function$
;
CREATE OR REPLACE FUNCTION public.ovr_driver_document_submit(p_document_id uuid, p_path text, p_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); d private.ovr_driver_documents%rowtype; meta jsonb; mime text; suffix text; size integer;
begin
 if not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 perform 1 from public.ovr_driver_profiles where user_id=actor and archived_at is null for share;
 if not found or not private.ovr_driver_documents_owner_allowed() then raise exception 'Accès chauffeur requis' using errcode='42501';end if;
 select * into d from private.ovr_driver_documents where id=p_document_id and driver_id=actor and current_version for update;
 if not found then raise exception 'Document introuvable' using errcode='42501';end if;
 if d.kind='identity' then raise exception 'Utilisez le dépôt des justificatifs d’identité' using errcode='22023';end if;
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
end $function$
;
revoke all on function public.ovr_driver_identity_begin(text,text,boolean),public.ovr_driver_identity_submit(uuid,text,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_identity_begin(text,text,boolean),public.ovr_driver_identity_submit(uuid,text,text,text,text,text,text) to authenticated;
commit;
notify pgrst,'reload schema';
