create table public.sales_handoffs(
 deal_id uuid primary key references public.sales_records(id),client_id uuid not null references public.clients(id),
 project_id uuid not null references public.projects(id),brief text not null,created_at timestamptz not null default now(),created_by uuid not null default auth.uid()
);
alter table public.sales_handoffs enable row level security;
revoke all on public.sales_handoffs from public,anon,authenticated;
grant select,insert(deal_id,client_id,project_id,brief) on public.sales_handoffs to authenticated;
create policy sales_handoff_read on public.sales_handoffs for select to authenticated using(exists(select from public.sales_records where id=deal_id));
create policy sales_handoff_create on public.sales_handoffs for insert to authenticated with check(exists(
 select from public.sales_records r join public.sales_stages s on s.id=r.stage_id join public.projects p on p.organization_id=r.organization_id and p.client_id=sales_handoffs.client_id
 join public.clients c on c.id=p.client_id and c.organization_id=p.organization_id
 where r.id=deal_id and r.kind='deal' and s.outcome='won' and p.id=sales_handoffs.project_id and public.sales_admin(r.organization_id)
));
create function public.sales_handoff(target uuid,existing_client uuid,existing_project uuid,client_name text,project_name text,handoff_brief text)
returns public.sales_handoffs language plpgsql security invoker set search_path='' as $$
declare deal public.sales_records;receipt public.sales_handoffs;client uuid=existing_client;project uuid=existing_project;brand uuid;result jsonb;
begin
 select * into strict deal from public.sales_records where id=target;
 if deal.kind<>'deal' or not public.sales_admin(deal.organization_id) then raise exception 'Sales administrator required';end if;
 perform pg_advisory_xact_lock(hashtextextended('sales handoff '||target::text,0));
 select * into receipt from public.sales_handoffs where deal_id=target;
 if found then return receipt;end if;
 if not exists(select from public.sales_stages where id=deal.stage_id and outcome='won') then raise exception 'Choose a won deal';end if;
 if project is not null then
 select p.client_id into strict client from public.projects p where p.id=project and p.organization_id=deal.organization_id and p.client_id is not null and (existing_client is null or p.client_id=existing_client);
 elsif client is null then
 result=public.create_commercial_client(deal.organization_id,client_name,client_name);
 client=(result->'canonical_client'->>'id')::uuid;brand=(result->'brand'->>'id')::uuid;
 end if;
 if project is null then
 if brand is null then select b.id into strict brand from public.agency_clients a join public.brands b on b.client_id=a.id and b.organization_id=a.organization_id where a.organization_id=deal.organization_id and a.canonical_client_id=client and b.status='active' order by b.is_default desc,b.id limit 1;end if;
 result=public.create_draft_project(deal.organization_id,gen_random_uuid(),project_name,handoff_brief,'project',client,brand,null,null,null,'','');
 project=(result->>'project_id')::uuid;
 end if;
 insert into public.sales_handoffs(deal_id,client_id,project_id,brief) values(target,client,project,coalesce(handoff_brief,'')) returning * into receipt;
 return receipt;
end $$;
revoke all on function public.sales_handoff(uuid,uuid,uuid,text,text,text) from public,anon;
grant execute on function public.sales_handoff(uuid,uuid,uuid,text,text,text) to authenticated;
