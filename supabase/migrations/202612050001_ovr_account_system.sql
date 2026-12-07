-- OVR account foundations. Apply after 202611250001_ovr_professional_portal.sql.
-- Does not provision an administrator. Assign admin roles only from trusted SQL/server tooling.
-- Expand the role constraint without leaving the table unprotected. Validate
-- existing rows, add the broader rule, then remove the narrower rule from migration 1.
do $$
begin
  if exists (
    select 1 from public.user_roles
    where role not in ('customer', 'professional', 'admin')
  ) then
    raise exception 'user_roles contains a role outside customer/professional/admin; resolve it before applying this migration.';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.user_roles'::regclass
      and conname = 'user_roles_account_role_check'
  ) then
    alter table public.user_roles
      add constraint user_roles_account_role_check
      check (role in ('customer', 'professional', 'admin'));
  end if;

  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.user_roles'::regclass
      and conname = 'user_roles_role_check'
  ) then
    alter table public.user_roles drop constraint user_roles_role_check;
  end if;
end;
$$;
alter table public.profiles add column if not exists account_status text not null default 'active' check (account_status in ('active','suspended'));
alter table public.businesses add column if not exists siret text not null default '';
create unique index if not exists businesses_siret_unique on public.businesses(siret) where siret <> '';

create table if not exists public.account_consents (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete restrict,
  consent_type text not null check (consent_type in ('terms','privacy')), accepted boolean not null,
  policy_version text not null default '2026-12', accepted_at timestamptz not null default now(),
  unique(user_id,consent_type,policy_version)
);
create table if not exists public.admin_notifications (
  id uuid primary key default gen_random_uuid(), notification_type text not null,
  user_id uuid references auth.users(id) on delete set null, account_type text not null check(account_type in ('customer','professional')),
  payload jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(), read_at timestamptz
);
create table if not exists public.admin_permissions (
  user_id uuid not null references auth.users(id) on delete restrict,
  permission text not null check(permission in ('manage_customers','manage_professionals','manage_admins','view_notifications')),
  granted_by uuid not null references auth.users(id), granted_at timestamptz not null default now(),
  primary key(user_id,permission)
);
create table if not exists public.web_push_subscriptions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete restrict,
  endpoint text not null unique, subscription jsonb not null, created_at timestamptz not null default now(), disabled_at timestamptz
);
create index if not exists admin_notifications_created_idx on public.admin_notifications(created_at desc);

create or replace function public.has_ovr_permission(required_permission text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.is_ovr_admin() and exists(select 1 from public.admin_permissions p where p.user_id=(select auth.uid()) and p.permission=required_permission)
$$;
insert into public.admin_permissions(user_id,permission,granted_by)
select r.user_id,p.permission,r.user_id from public.user_roles r cross join (values('manage_customers'),('manage_professionals'),('manage_admins'),('view_notifications')) p(permission) where r.role='admin'
on conflict(user_id,permission) do nothing;

create or replace function public.admin_set_business_status(target_business_id uuid,new_status text)
returns public.businesses language plpgsql security definer set search_path='' as $$
declare updated public.businesses;
begin
 if not public.has_ovr_permission('manage_professionals') then raise exception 'Professional management permission required.' using errcode='42501'; end if;
 if new_status not in ('pending','approved','rejected','suspended') then raise exception 'Invalid account status.' using errcode='22023'; end if;
 update public.businesses set status=new_status,updated_at=now() where id=target_business_id returning * into updated;
 if not found then raise exception 'Business not found.' using errcode='P0002'; end if;
 return updated;
end $$;

create or replace function public.admin_set_request_status(target_request_id uuid,new_status text,note text default '')
returns public.event_requests language plpgsql security definer set search_path='' as $$
declare updated public.event_requests;
begin
 if not public.has_ovr_permission('manage_professionals') then raise exception 'Professional management permission required.' using errcode='42501'; end if;
 if new_status not in ('submitted','under_review','accepted','declined','cancelled') then raise exception 'Invalid request status.' using errcode='22023'; end if;
 update public.event_requests set status=new_status,updated_at=now() where id=target_request_id returning * into updated;
 if not found then raise exception 'Request not found.' using errcode='P0002'; end if;
 insert into public.admin_request_notes(request_id,admin_id,note,updated_at) values(target_request_id,(select auth.uid()),coalesce(note,''),now())
 on conflict(request_id) do update set admin_id=excluded.admin_id,note=excluded.note,updated_at=now();
 return updated;
end $$;

-- No role is inferred for an OAuth identity. Only the authenticated owner may claim one public role once.
create or replace function public.bootstrap_ovr_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare m jsonb := coalesce(new.raw_user_meta_data,'{}'::jsonb); n text := coalesce(m->>'full_name',m->>'name','');
begin
 insert into public.profiles(id,email,first_name,last_name,phone) values(new.id,coalesce(new.email,''),coalesce(nullif(m->>'first_name',''),split_part(n,' ',1),''),coalesce(nullif(m->>'last_name',''),nullif(regexp_replace(n,'^\S+\s*',''),n),''),coalesce(m->>'phone','')) on conflict(id) do nothing;
 return new;
end $$;

create or replace function public.complete_ovr_registration(account_type text, account_data jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); existing_role text; biz_name text; consent_terms boolean; consent_privacy boolean;
begin
 if uid is null then raise exception 'Authentication required.' using errcode='42501'; end if;
 if account_type not in ('customer','professional') then raise exception 'Invalid account type.' using errcode='22023'; end if;
 select role into existing_role from public.user_roles where user_id=uid for update;
 if existing_role = 'admin' then return existing_role; end if;
 if existing_role is not null and existing_role <> account_type then
   -- Migration 1 assigned every new Auth user the professional role. Permit
   -- only legacy customer accounts explicitly marked customer in Auth metadata
   -- and with no company record to be corrected during first completion.
   if existing_role = 'professional' and account_type = 'customer'
      and exists (select 1 from auth.users u where u.id=uid and u.raw_user_meta_data->>'account_type'='customer')
      and not exists (select 1 from public.businesses b where b.owner_id=uid) then
     update public.user_roles set role='customer' where user_id=uid;
     existing_role := 'customer';
   else
     raise exception 'Account type cannot be changed.' using errcode='42501';
   end if;
 end if;
 consent_terms := coalesce((account_data->>'terms_accepted')::boolean,false);
 consent_privacy := coalesce((account_data->>'privacy_accepted')::boolean,false);
 if not consent_terms or not consent_privacy then raise exception 'Both legal consents are required.' using errcode='22023'; end if;
 if existing_role is null then
   insert into public.user_roles(user_id,role) values(uid,account_type) on conflict(user_id) do nothing;
   if not found then
     select role into existing_role from public.user_roles where user_id=uid for update;
     if existing_role = 'admin' then return existing_role; end if;
     if existing_role is distinct from account_type then raise exception 'Account type cannot be changed.' using errcode='42501'; end if;
   end if;
 end if;
 update public.profiles set first_name=coalesce(account_data->>'first_name',first_name),last_name=coalesce(account_data->>'last_name',last_name),phone=coalesce(account_data->>'phone',phone),updated_at=now() where id=uid;
 if account_type='professional' then
   biz_name := trim(coalesce(account_data->>'business_name',''));
   if length(biz_name)<2 or length(regexp_replace(coalesce(account_data->>'siret',''),'[^0-9]','','g'))<>14 then raise exception 'Company name and a 14 digit SIRET are required.' using errcode='22023'; end if;
   insert into public.businesses(owner_id,name,legal_name,siret,phone,address,status) values(uid,biz_name,coalesce(account_data->>'legal_name',''),regexp_replace(account_data->>'siret','[^0-9]','','g'),coalesce(account_data->>'business_phone',''),coalesce(account_data->>'address',''),'pending') on conflict(owner_id) do update set name=excluded.name,siret=excluded.siret,phone=excluded.phone,address=excluded.address,status='pending',updated_at=now();
 end if;
 insert into public.account_consents(user_id,consent_type,accepted) values(uid,'terms',true), (uid,'privacy',true) on conflict(user_id,consent_type,policy_version) do nothing;
 insert into public.admin_notifications(notification_type,user_id,account_type,payload)
 values('account_registration',uid,account_type,jsonb_build_object('email',(select email from public.profiles where id=uid),'first_name',account_data->>'first_name','last_name',account_data->>'last_name','phone',account_data->>'phone','business_name',account_data->>'business_name','siret',account_data->>'siret','business_phone',account_data->>'business_phone','business_address',account_data->>'address','registered_at',now()));
 return account_type;
end $$;

create or replace function public.admin_set_customer_status(target_user_id uuid,new_status text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.has_ovr_permission('manage_customers') then raise exception 'Customer management permission required.' using errcode='42501'; end if;
 if new_status not in ('active','suspended') then raise exception 'Invalid account status.' using errcode='22023'; end if;
 if not exists(select 1 from public.user_roles where user_id=target_user_id and role='customer') then raise exception 'Customer not found.' using errcode='P0002'; end if;
 update public.profiles set account_status=new_status,updated_at=now() where id=target_user_id;
end $$;

create or replace function public.admin_set_user_role(target_user_id uuid,new_role text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.has_ovr_permission('manage_admins') then raise exception 'Administrator management permission required.' using errcode='42501'; end if;
 if new_role not in ('customer','professional','admin') then raise exception 'Invalid role.' using errcode='22023'; end if;
 if not exists(select 1 from public.profiles where id=target_user_id) then raise exception 'Account not found.' using errcode='P0002'; end if;
 insert into public.user_roles(user_id,role) values(target_user_id,new_role) on conflict(user_id) do update set role=excluded.role;
 if new_role='admin' then
   insert into public.admin_permissions(user_id,permission,granted_by) values
   (target_user_id,'manage_customers',(select auth.uid())),(target_user_id,'manage_professionals',(select auth.uid())),(target_user_id,'manage_admins',(select auth.uid())),(target_user_id,'view_notifications',(select auth.uid()))
   on conflict(user_id,permission) do nothing;
 else delete from public.admin_permissions where user_id=target_user_id;
 end if;
end $$;

create or replace function public.upsert_ovr_business_profile(business_name text,business_legal_name text,business_phone text,business_address text,business_siret text)
returns public.businesses language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); result public.businesses;
begin
 if uid is null or not exists(select 1 from public.user_roles where user_id=uid and role='professional') then raise exception 'Professional account required.' using errcode='42501'; end if;
 if length(trim(business_name))<2 or length(regexp_replace(coalesce(business_siret,''),'[^0-9]','','g'))<>14 then raise exception 'Company name and 14 digit SIRET are required.' using errcode='22023'; end if;
 insert into public.businesses(owner_id,name,legal_name,phone,address,siret,status) values(uid,trim(business_name),coalesce(trim(business_legal_name),''),coalesce(trim(business_phone),''),coalesce(trim(business_address),''),regexp_replace(business_siret,'[^0-9]','','g'),'pending')
 on conflict(owner_id) do update set name=excluded.name,legal_name=excluded.legal_name,phone=excluded.phone,address=excluded.address,siret=excluded.siret,status=case when public.businesses.siret=excluded.siret then public.businesses.status else 'pending' end,updated_at=now() returning * into result;
 return result;
end $$;

alter table public.account_consents enable row level security;
alter table public.admin_notifications enable row level security;
alter table public.admin_permissions enable row level security;
alter table public.web_push_subscriptions enable row level security;
create policy "consents read self admin" on public.account_consents for select to authenticated using(user_id=(select auth.uid()) or (select public.is_ovr_admin()));
create policy "notifications admin read" on public.admin_notifications for select to authenticated using((select public.is_ovr_admin()));
create policy "notifications admin update" on public.admin_notifications for update to authenticated using((select public.is_ovr_admin())) with check((select public.is_ovr_admin()));
create policy "permissions self admin read" on public.admin_permissions for select to authenticated using(user_id=(select auth.uid()) or (select public.is_ovr_admin()));
create policy "push own insert" on public.web_push_subscriptions for insert to authenticated with check(user_id=(select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role='admin'));
create policy "push own read update delete" on public.web_push_subscriptions for all to authenticated using(user_id=(select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role='admin')) with check(user_id=(select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role='admin'));
alter policy "profile read self or admin" on public.profiles
  using (id=(select auth.uid()) or (select public.is_ovr_admin()));
alter policy "profile update self" on public.profiles
  using (id=(select auth.uid()) and account_status='active')
  with check (id=(select auth.uid()) and account_status='active');
revoke insert on public.businesses from authenticated;
revoke all on public.account_consents,public.admin_notifications,public.admin_permissions,public.web_push_subscriptions from anon,authenticated;
grant select on public.account_consents,public.admin_notifications,public.admin_permissions to authenticated;
grant select,insert,update,delete on public.web_push_subscriptions to authenticated;
grant update (read_at) on public.admin_notifications to authenticated;
revoke all on function public.complete_ovr_registration(text,jsonb),public.admin_set_customer_status(uuid,text),public.upsert_ovr_business_profile(text,text,text,text,text),public.admin_set_user_role(uuid,text),public.has_ovr_permission(text),public.admin_set_business_status(uuid,text),public.admin_set_request_status(uuid,text,text) from public,anon;
grant execute on function public.complete_ovr_registration(text,jsonb),public.admin_set_customer_status(uuid,text),public.upsert_ovr_business_profile(text,text,text,text,text),public.admin_set_user_role(uuid,text),public.has_ovr_permission(text),public.admin_set_business_status(uuid,text),public.admin_set_request_status(uuid,text,text) to authenticated;

-- Admins can read all accounts through the role/profile policies, but role writes stay server-only.
do $$ begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') then
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='admin_notifications') then execute 'alter publication supabase_realtime add table public.admin_notifications'; end if;
 end if;
end $$;
