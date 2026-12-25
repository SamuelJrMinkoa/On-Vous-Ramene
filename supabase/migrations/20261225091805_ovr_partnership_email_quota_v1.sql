create table public.ovr_partnership_quota_v1(
  bucket integer primary key check(bucket between 0 and 4096), slot bigint not null, hits integer not null check(hits > 0)
);
alter table public.ovr_partnership_quota_v1 enable row level security;
revoke all on public.ovr_partnership_quota_v1 from public, anon, authenticated;
create function public.ovr_partnership_consume_quota_v1(p_network integer,p_sender integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare current_slot bigint := floor(extract(epoch from now())/3600)::bigint; k integer; lim integer;
begin
 if p_network is null or p_network not between 0 and 2047 or p_sender is null or p_sender not between 0 and 2047 then return false; end if;
 for k,lim in select * from (values(p_network,12),(2048+p_sender,6),(4096,40)) as caps(k,lim) loop
  insert into public.ovr_partnership_quota_v1 as t(bucket,slot,hits) values(k,current_slot,1)
  on conflict(bucket) do update set slot=excluded.slot,hits=case when t.slot=excluded.slot then t.hits+1 else 1 end
  where t.slot<>excluded.slot or t.hits<lim;
  if not found then return false; end if;
 end loop;
 return true;
end; $$;
revoke all on function public.ovr_partnership_consume_quota_v1(integer,integer) from public, anon, authenticated;
grant execute on function public.ovr_partnership_consume_quota_v1(integer,integer) to service_role;