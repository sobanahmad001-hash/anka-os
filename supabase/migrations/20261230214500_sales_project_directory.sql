-- Sales service relationships, never delivery projects or contact grants.
create table sales_private.project_clients(
 id uuid primary key default gen_random_uuid(),
 company uuid not null references public.organizations(id),
 business uuid not null references public.sales_pipelines(id),
 name text not null check(length(name) between 1 and 120),
 added_by uuid not null, added_at timestamptz not null default now(),
 unique(company,business,id)
);
create unique index sales_client_name on sales_private.project_clients(company,business,lower(name));

create table sales_private.project_directory(
 id uuid primary key default gen_random_uuid(),
 company uuid not null references public.organizations(id),
 business uuid not null references public.sales_pipelines(id),
 client uuid, manager uuid not null, agents uuid[] not null,
 name text not null check(length(name) between 1 and 120),
 status text not null check(status in ('draft','ready','paused','archived')),
 guide jsonb not null, revision bigint not null default 1,
 unique(company,business,id),
 foreign key(company,business,client) references sales_private.project_clients(company,business,id)
);
create unique index sales_project_name on sales_private.project_directory(company,business,lower(name));
create table sales_private.project_campaigns(
 company uuid not null,business uuid not null,project uuid not null,
 label text not null check(length(label) between 1 and 100),
 foreign key(company,business,project) references sales_private.project_directory(company,business,id)
);
create unique index sales_project_campaign on sales_private.project_campaigns(company,business,lower(label));
create table sales_private.project_strategies(
 company uuid not null,business uuid not null,project uuid not null,
 campaign uuid primary key,
 foreign key(company,business,project) references sales_private.project_directory(company,business,id)
);
alter table sales_private.project_strategies enable row level security;
revoke all on sales_private.project_strategies from public,anon,authenticated,anka_sales_only,service_role;
create table sales_private.project_changes(
 project uuid not null, revision bigint not null, actor uuid not null,
 saved_at timestamptz not null default now(), snapshot jsonb not null,
 primary key(project,revision)
);
alter table sales_private.project_clients enable row level security;
alter table sales_private.project_directory enable row level security;
alter table sales_private.project_campaigns enable row level security;
alter table sales_private.project_changes enable row level security;
revoke all on sales_private.project_clients,sales_private.project_directory,
 sales_private.project_campaigns,sales_private.project_changes from public,anon,authenticated,anka_sales_only,service_role;

create function public.sales_project_directory(company_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 actor uuid=auth.uid(); lvl text=sales_private.business_role(company_id,actor);
 own boolean=sales_private.business_admin(company_id);
 team jsonb='{"pipelines":[]}';
begin
 if actor is null or auth.jwt()->>'client_id' is not null or
  coalesce(auth.jwt()->>'role','') not in ('authenticated','anka_sales_only')
  or not (own or coalesce(lvl in ('rep','manager'),false)) then raise insufficient_privilege; end if;
 if own or lvl='manager' then team=public.sales_business_team(company_id); end if;
 return jsonb_build_object('owner',own,'manager',lvl='manager','businesses',team->'pipelines',
  'clients',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'business',c.business,'name',c.name) order by c.name)
   from sales_private.project_clients c where c.company=company_id and exists
    (select from jsonb_array_elements(team->'pipelines') b where b->>'id'=c.business::text)),'[]'),
  'projects',coalesce((select jsonb_agg(
    (case when lvl='rep' then to_jsonb(p)-'agents'-'manager'-'company'-'client' else to_jsonb(p)||jsonb_build_object('strategies',coalesce((
      select jsonb_agg(s.campaign) from sales_private.project_strategies s where s.project=p.id
     ),'[]')) end)
     || jsonb_build_object('businessName',b.name,'clientName',c.name,'campaigns',coalesce((
      select jsonb_agg(k.label order by k.label) from sales_private.project_campaigns k where k.project=p.id
     ),'[]')) order by b.name,p.name)
   from sales_private.project_directory p join public.sales_pipelines b on b.id=p.business and b.organization_id=p.company
   left join sales_private.project_clients c on c.id=p.client
   where p.company=company_id and (own or
    (lvl='manager' and p.manager=actor and 'manage'=any(sales_private.business_rights(company_id,p.business,actor))) or
    (lvl='rep' and actor=any(p.agents) and p.status='ready' and
     'manage'=any(sales_private.business_rights(company_id,p.business,p.manager))))),'[]'));
end $$;

create function public.sales_project_save(company_id uuid,business_id uuid,entry jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
 actor uuid=auth.uid(); own boolean=sales_private.business_admin(company_id);
 scope jsonb; label text=btrim(entry->>'name'); leader uuid; workers uuid[];
 pid uuid=(entry->>'id')::uuid; customer uuid=(entry->>'client')::uuid;
 notes jsonb=coalesce(entry->'guide','{}'); links jsonb=coalesce(entry->'campaigns','[]');
 strategies uuid[]; available jsonb;
 old_row sales_private.project_directory; result sales_private.project_directory;
begin
 -- Reuse Sales' authenticated, active and delegated team choices, including appointment-only reps.
 select b into scope from jsonb_array_elements(public.sales_business_team(company_id)->'pipelines') b
  where b->>'id'=business_id::text;
 if scope is null then raise insufficient_privilege; end if;
 if label is null or length(label) not between 1 and 120 or pg_catalog.pg_column_size(entry)>96000 then
  raise invalid_parameter_value; end if;
 if entry->>'kind'='client' then
  insert into sales_private.project_clients(company,business,name,added_by)
   values(company_id,business_id,label,actor) returning id into pid;
  return pid;
 end if;
 if entry->>'kind' is distinct from 'project' then raise invalid_parameter_value; end if;
 leader=(entry->>'manager')::uuid;
 if own then
  if not exists(select from jsonb_array_elements(scope->'members') m where m->>'role'='manager'
    and m->>'id'=leader::text and m->>'eligible'='true' and m->'rights' ? 'manage') then raise insufficient_privilege; end if;
 elsif leader is distinct from actor then raise insufficient_privilege; end if;
 if customer is not null and not exists(select from sales_private.project_clients c
  where c.id=customer and c.company=company_id and c.business=business_id) then raise insufficient_privilege; end if;
 if jsonb_typeof(entry->'agents') is distinct from 'array' or jsonb_typeof(links)<>'array'
    or jsonb_array_length(links)>100 or jsonb_typeof(notes)<>'object' then raise invalid_parameter_value; end if;
 workers=array(select distinct value::uuid from jsonb_array_elements_text(entry->'agents'));
 if exists(select from unnest(workers) a where not exists(select from jsonb_array_elements(scope->'members') m
   where m->>'id'=a::text and m->>'role'='rep' and m->>'eligible'='true')) then raise insufficient_privilege; end if;
 if exists(select from jsonb_each(notes) n where n.key not in
  ('service','territory','goal','strategy','qualification','script','objections','knowledge','channels')
  or jsonb_typeof(n.value)<>'string' or length(n.value#>>'{}')>5000)
  or exists(select from jsonb_array_elements(links) l where jsonb_typeof(l)<>'string') then raise invalid_parameter_value; end if;
 if entry->>'status'='ready' and nullif(btrim(notes->>'service'),'') is null then raise invalid_parameter_value; end if;
 -- Approval records stay in Lead operations. Resolve only through the caller's existing scope.
 -- An installation without the acquisition module can still manage projects without links.
 if entry ? 'strategies' and jsonb_typeof(entry->'strategies')<>'array' then raise invalid_parameter_value; end if;
 strategies=array(select distinct value::uuid from jsonb_array_elements_text(entry->'strategies'));
 if cardinality(strategies)>0 then
  available=public.sales_supply(company_id)->'campaigns';
  if exists(select from unnest(strategies) requested where not exists(
     select from jsonb_array_elements(available) c where c->>'id'=requested::text and c->>'pipeline'=business_id::text
   )) then raise insufficient_privilege; end if;
 end if;
 if pid is null then
  insert into sales_private.project_directory(company,business,client,manager,agents,name,status,guide)
   values(company_id,business_id,customer,leader,workers,label,entry->>'status',notes) returning * into result;
 else
  select * into old_row from sales_private.project_directory p where p.id=pid and p.company=company_id
    and p.business=business_id and (own or p.manager=actor) for update;
  if not found then raise insufficient_privilege; end if;
  if old_row.revision is distinct from (entry->>'revision')::bigint then raise serialization_failure; end if;
  if customer is distinct from old_row.client then raise invalid_parameter_value; end if;
  update sales_private.project_directory set manager=leader,agents=workers,name=label,status=entry->>'status',
    guide=notes,revision=revision+1 where id=pid returning * into result;
  delete from sales_private.project_campaigns where project=pid;
  delete from sales_private.project_strategies where project=pid;
 end if;
 insert into sales_private.project_campaigns(company,business,project,label)
  select company_id,business_id,result.id,btrim(value) from jsonb_array_elements_text(links);
 insert into sales_private.project_strategies(company,business,project,campaign)
  select company_id,business_id,result.id,unnest(strategies);
 insert into sales_private.project_changes(project,revision,actor,snapshot)
  values(result.id,result.revision,actor,to_jsonb(result)||jsonb_build_object('campaigns',links,'strategies',strategies));
 return result.id;
end $$;
revoke all on function public.sales_project_directory(uuid), public.sales_project_save(uuid,uuid,jsonb)
 from public,anon,service_role;
grant execute on function public.sales_project_directory(uuid), public.sales_project_save(uuid,uuid,jsonb)
 to authenticated,anka_sales_only;
