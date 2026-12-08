create table public.sales_pipelines(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 name text not null check(length(trim(name)) between 1 and 120),
 unique(organization_id,name)
);
create table public.sales_stages(
 id uuid primary key default gen_random_uuid(),
 pipeline_id uuid not null references public.sales_pipelines(id),
 name text not null check(length(trim(name)) between 1 and 120),
 position integer not null default 100,
 outcome text not null default 'open' check(outcome in ('open','won','lost')),
 retired boolean not null default false,
 unique(pipeline_id,name)
);
alter table public.sales_records add column stage_id uuid references public.sales_stages(id);
create index sales_deal_stage on public.sales_records(stage_id) where kind='deal';
alter table public.sales_pipelines enable row level security;
alter table public.sales_stages enable row level security;
revoke all on public.sales_pipelines,public.sales_stages from public,anon,authenticated;
grant select,insert(organization_id,name),update(name) on public.sales_pipelines to authenticated;
grant select,insert(pipeline_id,name,position,outcome),update(name,position,outcome,retired) on public.sales_stages to authenticated;
grant insert(stage_id),update(stage_id) on public.sales_records to authenticated;
create policy sales_pipeline_read on public.sales_pipelines for select to authenticated using(public.sales_role(organization_id) is not null);
create policy sales_pipeline_manage on public.sales_pipelines for all to authenticated using(public.sales_admin(organization_id)) with check(public.sales_admin(organization_id));
create policy sales_stage_read on public.sales_stages for select to authenticated using(exists(select from public.sales_pipelines where id=pipeline_id));
create policy sales_stage_manage on public.sales_stages for all to authenticated using(exists(select from public.sales_pipelines where id=pipeline_id and public.sales_admin(organization_id))) with check(exists(select from public.sales_pipelines where id=pipeline_id and public.sales_admin(organization_id)));
create function public.sales_seed_pipeline(org uuid) returns void language plpgsql security definer set search_path='' as $$
declare pipeline uuid;
begin
 insert into public.sales_pipelines(organization_id,name) values(org,'Sales') returning id into pipeline;
 insert into public.sales_stages(pipeline_id,name,position,outcome)
 select pipeline,label,n,case label when 'Won' then 'won' when 'Lost' then 'lost' else 'open' end
 from unnest(array['New','Contacted','Qualified','Proposal','Negotiation','Won','Lost']) with ordinality as s(label,n);
end $$;
revoke all on function public.sales_seed_pipeline(uuid) from public,anon,authenticated;
select public.sales_seed_pipeline(id) from public.organizations;
create function public.sales_seed_new_org() returns trigger language plpgsql security definer set search_path='' as $$
begin perform public.sales_seed_pipeline(new.id);return new;end $$;
revoke all on function public.sales_seed_new_org() from public;
create trigger sales_seed_new_org after insert on public.organizations for each row execute function public.sales_seed_new_org();
update public.sales_records r set stage_id=s.id from public.sales_stages s join public.sales_pipelines p on p.id=s.pipeline_id where p.organization_id=r.organization_id and s.name='New' and r.kind='deal';
create function public.sales_validate_stage() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind='deal' and new.stage_id is null then
 select s.id into new.stage_id from public.sales_stages s join public.sales_pipelines p on p.id=s.pipeline_id where p.organization_id=new.organization_id and not s.retired and s.outcome='open' order by p.name,s.position,s.id limit 1;
 if new.stage_id is null then raise exception 'Configure an open stage before creating a deal';end if;
 end if;
 if new.stage_id is not null and (new.kind<>'deal' or not exists(select from public.sales_stages s join public.sales_pipelines p on p.id=s.pipeline_id where s.id=new.stage_id and p.organization_id=new.organization_id and (not s.retired or (tg_op='UPDATE' and old.stage_id=new.stage_id)))) then raise exception 'Choose an active stage in this organization';end if;
 return new;
end $$;
revoke all on function public.sales_validate_stage() from public;
create trigger sales_validate_stage before insert or update of stage_id on public.sales_records for each row execute function public.sales_validate_stage();
