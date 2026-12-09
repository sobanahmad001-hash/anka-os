create table public.sales_research_provider(
 organization_id uuid primary key references public.organizations(id),
 connection_id uuid not null references public.integration_connections(id),
 request_limit_microusd bigint not null check(request_limit_microusd between 1 and 250000),
 daily_limit_microusd bigint not null check(daily_limit_microusd between 1 and 2000000)
);
create table public.sales_research_runs(
 id uuid primary key,company_id uuid not null references public.sales_records(id),organization_id uuid not null references public.organizations(id),
 actor_id uuid not null references auth.users(id),mode text not null check(mode in ('research','question')),prompt_hash text not null,
 reserved bigint not null,actual bigint,status text not null default 'reserved',result jsonb,created_at timestamptz not null default now()
);
alter table public.sales_research_provider enable row level security;
alter table public.sales_research_runs enable row level security;
revoke all on public.sales_research_provider,public.sales_research_runs from public,anon,authenticated;
grant select on public.sales_research_runs to authenticated;
create policy sales_run_read on public.sales_research_runs for select to authenticated using(public.sales_can_edit(company_id));
grant all on public.sales_research_provider,public.sales_research_runs to service_role;
create function public.sales_research_reserve(request_id uuid,company uuid,actor uuid,operation text,fingerprint text,ceiling bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare rec public.sales_records;config public.sales_research_provider;prior public.sales_research_runs;spent bigint;
begin
 select * into strict rec from public.sales_records where id=company and kind='company' and not archived;
 if not exists(select from public.organization_memberships m left join public.sales_access a on a.organization_id=m.organization_id and a.user_id=m.user_id where m.organization_id=rec.organization_id and m.user_id=actor and m.member_kind='team' and m.status='active' and (m.role in ('operations_admin','system_owner') or (a.access_level='rep' and rec.owner_id=actor))) then raise exception 'Company assignment required';end if;
 select * into strict config from public.sales_research_provider where organization_id=rec.organization_id for update;
 select * into prior from public.sales_research_runs where id=request_id;
 if found then
 if (prior.company_id,prior.actor_id,prior.mode,prior.prompt_hash) is distinct from (company,actor,operation,fingerprint) then raise exception 'Request identifier already used';end if;
 return jsonb_build_object('replay',true,'status',prior.status,'result',prior.result,'actual',prior.actual);
 end if;
 select coalesce(sum(coalesce(actual,reserved)),0) into spent from public.sales_research_runs where organization_id=rec.organization_id and created_at>=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 if ceiling<=0 or ceiling>config.request_limit_microusd or spent+ceiling>config.daily_limit_microusd then raise exception 'Sales research budget unavailable';end if;
 insert into public.sales_research_runs(id,company_id,organization_id,actor_id,mode,prompt_hash,reserved) values(request_id,company,rec.organization_id,actor,operation,fingerprint,ceiling);
 return jsonb_build_object('replay',false,'connection',config.connection_id);
end $$;
revoke all on function public.sales_research_reserve(uuid,uuid,uuid,text,text,bigint) from public,anon,authenticated;
grant execute on function public.sales_research_reserve(uuid,uuid,uuid,text,text,bigint) to service_role;
